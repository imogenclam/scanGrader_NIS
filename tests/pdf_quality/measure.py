"""Измеряет PDF-01 на исходниках и копиях из internal/pdf.Compress."""
import argparse
import hashlib
import json
import math
import platform
import re
import subprocess
import tempfile
from datetime import datetime, timezone
from pathlib import Path


DPI = 180
LIMIT = 20 * 1024 * 1024


def run(*cmd):
    return subprocess.run(cmd, check=True, capture_output=True, text=True, encoding='utf-8', timeout=45)


def version(*cmd):
    completed = run(*cmd)
    return (completed.stdout or completed.stderr).splitlines()[0].strip()


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def info(path):
    summary = run('pdfinfo', str(path)).stdout
    pages = int(re.search(r'^Pages:\s+(\d+)', summary, re.MULTILINE).group(1))
    text_layer = bool(run('pdftotext', str(path), '-').stdout.strip())
    return {'bytes': path.stat().st_size, 'pages': pages, 'sha256': digest(path), 'text_layer': text_layer}


def distance(a, b):
    previous = list(range(len(b) + 1))
    for i, first in enumerate(a, 1):
        current = [i]
        for j, second in enumerate(b, 1):
            current.append(min(current[-1] + 1, previous[j] + 1, previous[j-1] + (first != second)))
        previous = current
    return previous[-1]


def normalized(text):
    # Цифры, буквы, регистр, скобки и знаки действий сохраняются.
    return ''.join(text.split())


def recognize(path, region, prefix):
    # В разметке PDF-точки отсчитываются от верхнего левого угла страницы.
    x, y, w, h = region['box_pt']
    ratio = DPI / 72
    left, top = math.floor(x * ratio), math.floor(y * ratio)
    right, bottom = math.ceil((x+w)*ratio), math.ceil((y+h)*ratio)
    page = str(region['page'])
    run('pdftoppm', '-f', page, '-l', page, '-singlefile', '-r', str(DPI), '-gray', '-png',
        '-x', str(left), '-y', str(top), '-W', str(right-left), '-H', str(bottom-top), str(path), str(prefix))
    crop = prefix.with_suffix('.png')
    raw = run('tesseract', str(crop), 'stdout', '-l', 'eng', '--oem', '1', '--psm', '7').stdout.rstrip('\r\n')
    expected, actual = normalized(region['reference']), normalized(raw)
    errors = distance(expected, actual)
    return {'raw': raw, 'normalized': actual, 'edit_distance': errors,
            'correct': max(0, len(expected) - errors), 'crop_sha256': digest(crop)}


def by_file(rows):
    files = {}
    for row in rows:
        name = row['file']
        if name in files:
            raise ValueError(f'В наборе PDF повторяется файл {name}.')
        files[name] = row
    return files


def score_case(case, event, source_dir, copy_dir, scratch):
    name = case['file']
    source, copy = source_dir / name, copy_dir / name
    before, after = info(source), info(copy)
    fragments = []
    for i, region in enumerate(case['regions']):
        fragments.append({**region, 'symbols': len(normalized(region['reference'])),
            'before': recognize(source, region, scratch / ('original-'+str(i))),
            'after': recognize(copy, region, scratch / ('copy-'+str(i)))})
    count = sum(r['symbols'] for r in fragments)
    if not count:
        raise ValueError(f'В разметке {name} нет символов для сравнения.')
    good_before = sum(r['before']['correct'] for r in fragments)
    good_after = sum(r['after']['correct'] for r in fragments)
    unchanged = case['sha256'] == event['source_sha256_before'] == event['source_sha256_after'] == before['sha256']
    checks = {'compress_accepted': event['compression_accepted'], 'source_unchanged': unchanged,
              'source_within_limit': 0 < before['bytes'] <= LIMIT,
              'copy_smaller_and_within_limit': 0 < after['bytes'] < before['bytes'] and after['bytes'] <= LIMIT,
              'pages_preserved': 0 < case['pages'] <= 5 and before['pages'] == after['pages'] == case['pages'],
              'only_raster': not before['text_layer'] and not after['text_layer'],
              'loss_at_most_5pp': 100 * (good_before - good_after) <= 5 * count}
    return {'file': name, 'before': before, 'after': after, 'compression': event,
            'symbols': count, 'correct_before': good_before, 'correct_after': good_after,
            'accuracy_before_pct': round(100*good_before/count, 3), 'accuracy_after_pct': round(100*good_after/count, 3),
            'loss_pp': round(100*(good_before-good_after)/count, 3), 'checks': checks,
            'passed': all(checks.values()), 'fragments': fragments}


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument('originals', type=Path)
    cli.add_argument('copies', type=Path)
    cli.add_argument('output', type=Path)
    args = cli.parse_args()
    manifest = json.loads((args.originals / 'manifest.json').read_text(encoding='utf-8'))
    cases = by_file(manifest['cases'])
    events = by_file(json.loads((args.copies / 'compression.json').read_text(encoding='utf-8')))
    if len(cases) < 5 or cases.keys() != events.keys():
        raise ValueError('Набор размеченных файлов отличается от протокола сжатия.')
    languages = run('tesseract', '--list-langs')
    catalog = re.search(r'"([^"]+)"', languages.stdout + languages.stderr)
    model = Path(catalog.group(1)) / 'eng.traineddata' if catalog else None
    report = {'test': 'PDF-01', 'utc': datetime.now(timezone.utc).isoformat(), 'system': platform.system(),
              'arch': platform.machine(), 'python': platform.python_version(), 'dpi': DPI,
              'language': 'eng', 'oem': 1, 'psm': 7,
              'tesseract': version('tesseract','--version'), 'poppler': version('pdftoppm','-v'),
              'ocr_model_sha256': digest(model) if model and model.is_file() else None,
              'input_manifest_sha256': digest(args.originals / 'manifest.json')}
    with tempfile.TemporaryDirectory(prefix='pdf01-') as temp:
        report['files'] = [score_case(case, events[name], args.originals, args.copies, Path(temp))
                           for name, case in cases.items()]
    report['passed'] = all(c['passed'] for c in report['files'])
    with args.output.open('x', encoding='utf-8') as target:
        json.dump(report, target, ensure_ascii=False, indent=2)
        target.write('\n')
    for row in report['files']:
        print(row['file'], row['correct_before'], row['correct_after'], '/', row['symbols'],
              'loss_pp=', row['loss_pp'], 'PASS' if row['passed'] else 'FAIL')
    return 0 if report['passed'] else 1


if __name__ == '__main__':
    raise SystemExit(main())
