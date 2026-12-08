"""Build twenty reproducible raster-only classroom scans and matching TeX references."""
import argparse
import hashlib
import json
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont
from reportlab.lib.utils import ImageReader
from reportlab.pdfgen import canvas


# Prompt, written reference, student argument, proposed score, alternative method.
PROOFS = [
    ("Для целого n ≥ 1 докажите, что n(n+1) чётно.", "Из двух соседних целых чисел одно чётно.", "По формуле суммы n(n+1) = 2(1 + ... + n). Справа удвоенное целое число.", 1, True),
    ("Докажите, что квадрат целого даёт остаток 0 или 1 при делении на 4.", "Подставим n = 2k или n = 2k+1 и раскроем квадрат.", "Квадраты n и n+2 отличаются на 4(n+1). Достаточно n = 0 и n = 1, их остатки 0 и 1.", 1, True),
    ("Докажите для действительных a, b, что (a+b)² ≥ 4ab.", "Разность левой и правой частей равна квадрату (a-b)².", "При ab ≤ 0 утверждение очевидно. При ab > 0 числа одного знака. По неравенству среднего (|a|+|b|)² ≥ 4|a||b| = 4ab. Левая часть равна (a+b)².", 1, True),
    ("Докажите, что 1+3+...+(2n-1) = n² при целом n ≥ 1.", "Индукция. Для n = 1 верно. Прибавив 2n+1 к n², получаем (n+1)².", "Каждое слагаемое 2k-1 = k²-(k-1)². При сложении от k=1 до n все промежуточные квадраты сокращаются.", 1, True),
    ("Докажите, что n³-n делится на 3 при любом целом n.", "Произведение (n-1)n(n+1) содержит число, кратное 3.", "По модулю 3 возможны 0, 1 и 2. Значения r³-r равны 0, 0 и 6. Каждый остаток даёт делимость на 3.", 1, True),
    ("Докажите, что n²+n+1 нечётно для каждого целого n.", "Слагаемое n(n+1) чётно, прибавление единицы меняет чётность.", "Из двух соседних чисел одно чётно. Поэтому произведение n(n+1) чётно и n(n+1)+1 нечётно.", 1, False),
    ("Найдите сумму 1/(k(k+1)) при k от 1 до n и докажите формулу.", "Разложим 1/(k(k+1)) = 1/k - 1/(k+1). Сумма равна n/(n+1).", "Ожидаю ответ n/(n+1). Для n=1 это 1/2.", 0.3, False),
    ("Докажите, что x²+1 ≥ 2x для всех действительных x.", "Вычитание 2x даёт квадрат (x-1)², который неотрицателен.", "Получаем (x-1)² ≥ 0 для любого x. Это квадрат действительного числа.", 1, False),
    ("Докажите, что произведение двух нечётных целых чисел нечётно.", "Произведение (2p+1)(2q+1) равно удвоенному целому плюс один.", "Проверил 3 и 5, получилось 15. Значит, так для любых двух чисел.", 0.2, False),
    ("Докажите, что квадрат чётного числа делится на 4.", "Если n=2k, то n²=4k².", "Запишем n=2k с целым k. Тогда n²=4k², поэтому делится на 4.", 1, False),
    ("Докажите для целых n ≥ 0 неравенство 2 в степени n ≥ n+1.", "Индукция от нуля. Удвоение n+1 даёт 2n+2, что не меньше n+2.", "При n=0 имеем 1 ≥ 1. Остальные значения получаются по индукции.", 0.2, False),
    ("Докажите для действительных a, b, что (a+b)² ≤ 2(a²+b²).", "Вычитание (a+b)² из правой части даёт (a-b)².", "Квадрат суммы равен a²+b², поэтому он меньше двойной суммы квадратов.", 0, False),
    ("Докажите, что квадратный корень из 2 иррационален.", "У несократимой дроби p/q равенство p²=2q² влечёт сначала чётность p, затем чётность q. Противоречие.", "Пусть p/q несократима. Тогда p²=2q², значит p чётно. На этом получаем противоречие.", 0.5, False),
    ("Для r ≠ 1 докажите, что 1+r+...+r в степени n равно (1-r в степени n+1)/(1-r).", "Умножим сумму S на 1-r. В разности S-rS останутся первый и последний члены.", "Пусть S = 1+r+...+r в степени n. Слагаемые в S-rS сокращаются до 1-r в степени (n+1). Делим на 1-r.", 1, False),
    ("Докажите, что соседние положительные целые числа взаимно просты.", "Любой их общий делитель делит разность 1.", "Соседние числа оба простые, поэтому общих делителей у них нет.", 0, False),
    ("Докажите, что n³ и n одной чётности при любом целом n.", "В произведении n(n-1)(n+1) есть чётный множитель.", "Если n чётно, его куб чётен. Если n нечётно, произведение трёх нечётных множителей нечётно.", 1, False),
    ("Докажите, что 1+2+...+n = n(n+1)/2 при целом n ≥ 1.", "Сложим прямую и обратную записи суммы. Получится n пар по n+1.", "Записал сумму в обратном порядке. Первая пара имеет сумму n+1, но не знаю, сколько таких пар считать.", 0.4, False),
    ("Докажите, что 10 в степени n минус 1 делится на 9 при целом n ≥ 1.", "По модулю 9 число 10 сравнимо с 1, поэтому любая положительная степень также сравнима с 1.", "При n=1 ответ 9. Одного примера достаточно.", 0.2, False),
    ("Докажите неравенство |x+y| ≤ |x|+|y| для действительных x и y.", "После возведения в квадрат достаточно xy ≤ |x||y|, что верно для любых знаков.", "Обе части неотрицательны. Разность их квадратов в порядке правая минус левая равна 2(|x||y|-xy) ≥ 0.", 1, False),
    ("Докажите, что из n ≥ 2 разных объектов можно выбрать n(n-1)/2 неупорядоченных пар.", "Есть n(n-1) упорядоченных пар, и каждая неупорядоченная посчитана дважды.", "Первый объект выбирается n способами, второй n-1. По правилу произведения получаю n(n-1) пар.", 0.5, False),
]


def wrap(text, font, width):
    line = ""
    for word in text.split():
        proposed = (line + " " + word).strip()
        if line and font.getlength(proposed) > width:
            yield line
            line = word
        else:
            line = proposed
    if line:
        yield line


def scan(path, font_path, title, sections):
    page = Image.new("L", (1180, 1500), 255)
    draw = ImageDraw.Draw(page)
    heading = ImageFont.truetype(str(font_path), 43)
    body = ImageFont.truetype(str(font_path), 31)
    draw.text((80, 90), title, font=heading, fill=20)
    y = 205
    for label, content in sections:
        draw.text((80, y), label, font=body, fill=50)
        y += 62
        for line in wrap(content, body, 1010):
            draw.text((80, y), line, font=body, fill=15)
            y += 52
        y += 50
    if y > 1460:
        raise ValueError("Содержимое вышло за границы страницы")
    output = canvas.Canvas(str(path), pagesize=(590, 750), invariant=1, pageCompression=1)
    output.setTitle(title)
    output.drawImage(ImageReader(page), 0, 0, width=590, height=750)
    output.showPage()
    output.save()


def render(folder, font_path):
    dest = folder / "cases"
    dest.mkdir(exist_ok=True)
    records = []
    checksums = []
    for idx, (theorem, reference, argument, proof_grade, alternative) in enumerate(PROOFS, 1):
        key = f"S2-{idx:02d}"
        x = idx - 5
        addend = 2 * idx + 1
        rhs = 3 * x + addend
        problem = f"Решите уравнение 3x + {addend} = {rhs}."
        intermediate = f"3x = {rhs} - {addend} = {3*x}."
        mode = idx % 3
        if mode == 1:
            answer = f"{intermediate} После деления на 3 получаю x = {x}."
            calc_grade = 1
        elif mode == 2:
            answer = f"{intermediate} Делить нужно на 3. Записал ответ x = {x + 2}."
            calc_grade = 0.7
        else:
            answer = f"Переписываю уравнение, получаю 3x = {rhs} + {addend}. Ответ x = {rhs+addend}."
            calc_grade = 0
        pdf = dest / (key + ".pdf")
        tex = dest / (key + ".tex")
        scan(pdf, font_path, "Учебная работа " + key,
             [("Задача 1", problem), ("Решение", answer), ("Задача 2", theorem), ("Доказательство", argument)])
        tex.write_text("\\documentclass{article}\n\\usepackage{fontspec}\n\\setmainfont{DejaVu Serif}\n"
                       "\\begin{document}\n\\paragraph{Задача 1} " + problem + " " + intermediate + f" Ответ $x={x}$.\n"
                       "\\paragraph{Задача 2} " + theorem + " " + reference + "\n\\end{document}\n", encoding="utf-8", newline="\n")
        records.append({"id": key, "pdf": "cases/" + pdf.name, "reference": "cases/" + tex.name,
                        "calculation": problem, "proof": theorem, "proposed_scores": [calc_grade, proof_grade],
                        "alternative_correct_proof": alternative})
        for name in [pdf, tex]:
            checksums.append(hashlib.sha256(name.read_bytes()).hexdigest() + "  cases/" + name.name)
    (folder / "manifest.json").write_text(json.dumps({"labels": "proposed", "max_per_task": 1, "cases": records},
                                           indent=2, ensure_ascii=False) + "\n", encoding="utf-8", newline="\n")
    (folder / "checksums.sha256").write_text("\n".join(checksums) + "\n", encoding="utf-8", newline="\n")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--font", type=Path, required=True, help="Путь к шрифту с кириллицей и математическими символами")
    args = parser.parse_args()
    render(Path(__file__).resolve().parent, args.font)
