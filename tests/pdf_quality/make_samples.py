"""Создаёт фиксированный набор растровых PDF и разметку подстрок для PDF-01."""
import hashlib
import io
import json
import random
import sys
from pathlib import Path

import PIL
import reportlab
from PIL import Image, ImageDraw, ImageFont
from reportlab import rl_config
from reportlab.lib.utils import ImageReader
from reportlab.pdfgen.canvas import Canvas


WIDTH, HEIGHT, SCALE = 480, 600, 5
BASELINES = [128, 205, 282]
# Формулы, стили страниц и координаты заданы до распознавания.
CASES = [
    ('01-arithmetic', 'Vera.ttf', 24, 34, 0.0,
     [['37 + 18 = 55', '72 - 28 = 44', '6 * 7 = 42']]),
    ('02-fractions', 'Vera.ttf', 21, 52, 0.6,
     [['(12 + 6) / 3 = 6', '3 / 4 + 1 / 4 = 1', '14 / 2 - 3 = 4']]),
    ('03-equations', 'VeraIt.ttf', 24, 44, -0.8,
     [['3x + 5 = 20', '3x = 15', 'x = 5']]),
    ('04-brackets', 'VeraBd.ttf', 20, 60, 0.3,
     [['3 * (7 + 5) = 36', '3 * 7 + 3 * 5 = 36', '21 + 15 = 36'],
      ['(16 - 4) / 4 = 3', '16 / 4 - 4 / 4 = 3', '4 - 1 = 3']]),
    ('05-substitution', 'Vera.ttf', 18, 76, -0.5,
     [['2x + 3 = 11', '2x = 8', 'x = 4'],
      ['2 * 4 + 3 = 11', '8 + 3 = 11', '11 = 11']]),
]


def emit_page(pdf, file_index, page_index, expressions, font, ink, angle):
    rng = random.Random(71025 + file_index * 31 + page_index)
    width, height = WIDTH * SCALE, HEIGHT * SCALE
    tone = Image.linear_gradient('L').point(lambda v: 248 - v * (4 + file_index) // 255)
    page = tone.resize((width, height))
    draw = ImageDraw.Draw(page)
    for _ in range(8500):
        x, y = rng.randrange(width), rng.randrange(height)
        draw.point((x, y), fill=rng.randrange(177, 236))
    if file_index in (2, 4):
        for y in range(68 * SCALE, height, 52 * SCALE):
            draw.line((28 * SCALE, y, (WIDTH - 28) * SCALE, y), fill=226, width=2)
    regions = []
    for baseline, expression in zip(BASELINES, expressions):
        left, top, box_width, box_height = 34, baseline - 38, 410, 60
        tile = Image.new('L', (box_width * SCALE, box_height * SCALE), 0)
        ImageDraw.Draw(tile).text((10 * SCALE, 38 * SCALE), expression, font=font,
                                  fill=255, anchor='ls')
        tile = tile.rotate(angle, resample=Image.Resampling.BICUBIC)
        page.paste(ink, (left * SCALE, top * SCALE, (left + box_width) * SCALE, (top + box_height) * SCALE), tile)
        regions.append({'page': page_index + 1, 'box_pt': [left, top, box_width, box_height], 'reference': expression})
    jpg = io.BytesIO()
    page.save(jpg, format='JPEG', quality=96, optimize=False, progressive=False)
    jpg.seek(0)
    pdf.drawImage(ImageReader(jpg), 0, 0, width=WIDTH, height=HEIGHT)
    pdf.showPage()
    return regions


def main(out):
    out.mkdir(exist_ok=False)
    font_dir = Path(reportlab.__file__).resolve().parent / 'fonts'
    rl_config.useA85 = 0
    manifest = {'pillow': PIL.__version__, 'reportlab': reportlab.Version, 'raster_px': [WIDTH*SCALE, HEIGHT*SCALE],
                'page_pt': [WIDTH, HEIGHT], 'cases': []}
    for i, (name, face, size, ink, tilt, pages) in enumerate(CASES, 1):
        font_file = font_dir / face
        font = ImageFont.truetype(str(font_file), size=SCALE * size)
        file = out / (name + '.pdf')
        pdf = Canvas(str(file), pagesize=(WIDTH, HEIGHT), invariant=1, pageCompression=1)
        pdf.setTitle('PDF-01 ' + name)
        pdf.setAuthor('Scan Grader')
        regions = []
        for j, expressions in enumerate(pages):
            regions.extend(emit_page(pdf, i, j, expressions, font, ink, tilt))
        pdf.save()
        manifest['cases'].append({'file': file.name, 'pages': len(pages), 'font': face,
                                  'font_sha256': hashlib.sha256(font_file.read_bytes()).hexdigest(),
                                  'font_pt': size, 'tilt_deg': tilt, 'ink_gray': ink,
                                  'sha256': hashlib.sha256(file.read_bytes()).hexdigest(), 'regions': regions})
    (out / 'manifest.json').write_text(json.dumps(manifest, indent=2, ensure_ascii=False) + '\n',
                                       encoding='utf-8', newline='\r\n')


if __name__ == '__main__':
    if len(sys.argv) != 2:
        raise SystemExit('Укажите новый каталог для синтетического набора.')
    main(Path(sys.argv[1]))
