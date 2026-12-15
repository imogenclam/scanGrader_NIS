package server

import (
	"cmp"
	"fmt"
	"regexp"
	"strconv"
	"strings"
	"unicode/utf8"

	"scangrader/internal/grading"
)

var texLiteralStart = regexp.MustCompile(`%[^\r\n]*|\\(?:[\\%]|begin\{verbatim\*?\}|verb\*?[^a-zA-Z\s])`)

// Ограниченная разметка заголовков. Макросы преподавателя не раскрываются.
const (
	sectionStart = `\\(?:(?:sub){0,2}section|(?:sub)?paragraph)\*?\s*\{\s*`
	itemStart    = `\\item\s*\[\s*`
	lineStart    = `^[\t ]*(?:\\textbf\s*\{\s*)?`
	taskLabel    = `(?i:задача|task|problem)[\s~\x{a0}]*(?:№[\s~\x{a0}]*)?`
	taskNumber   = `([0-9]+(?:\.[0-9]+)*)(?:[\s~\x{a0}.:;,\]})—–-]|$)`
	taskCommand  = `\\task\s*\{\s*([0-9]+)\s*\}`
)

var referenceNumber = regexp.MustCompile(
	`(?m)(?:` + sectionStart + "|" + itemStart + "|" + lineStart + ")" + taskLabel + taskNumber + "|" + taskCommand,
)

func afterTeXLiteral(token, rest string) string {
	if strings.HasPrefix(token, "\\begin{") {
		_, after, _ := strings.Cut(rest, strings.Replace(token, "\\begin", "\\end", 1))
		return after
	}
	if strings.HasPrefix(token, "\\verb") {
		delimiter, size := utf8.DecodeLastRuneInString(token)
		i := strings.IndexAny(rest, string(delimiter)+"\r\n")
		if i < 0 {
			return ""
		}
		if strings.HasPrefix(rest[i:], string(delimiter)) {
			return rest[i+size:]
		}
		return rest[i:]
	}
	return rest
}

func referenceHeadings(source string) string {
	var out strings.Builder
	for {
		pos := texLiteralStart.FindStringIndex(source)
		if pos == nil {
			break
		}
		out.WriteString(source[:pos[0]])
		token := source[pos[0]:pos[1]]
		if token[0] == '%' {
			out.WriteByte(' ')
		} else {
			// После дословного фрагмента текст уже не находится в начале строки.
			out.WriteString("{}")
		}
		source = afterTeXLiteral(token, source[pos[1]:])
	}
	out.WriteString(source)
	return out.String()
}

func validateReferenceNumbers(source string, tasks []grading.Task) error {
	maxima := make(map[int]bool, len(tasks))
	for _, task := range tasks {
		maxima[task.Number] = true
	}
	seen := make(map[int]bool)
	headings := referenceHeadings(strings.TrimPrefix(source, "\uFEFF"))
	for _, match := range referenceNumber.FindAllStringSubmatch(headings, -1) {
		raw := cmp.Or(match[1], match[2])
		if strings.Contains(raw, ".") {
			continue // Подпункты 1.1 и 1.2 не повторяют номер задачи 1.
		}
		number, err := strconv.Atoi(raw)
		if err != nil || number < 1 || number > 1000 {
			return reject(400, "Укажите в эталоне номера задач от 1 до 1000.")
		}
		if seen[number] {
			return reject(400, fmt.Sprintf("В эталоне повторяется номер задачи %d. Исправьте нумерацию решений.", number))
		}
		if !maxima[number] {
			return reject(400, fmt.Sprintf("Укажите максимальный балл для задачи %d из эталона.", number))
		}
		seen[number] = true
	}
	return nil
}
