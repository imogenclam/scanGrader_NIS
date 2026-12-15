package server

import (
	"bytes"
	"encoding/json"
	"fmt"
	"os"
	"strings"
	"testing"
)

func TestRejectedPublicationRestoresPrivateDraft(t *testing.T) {
	_, teacher, _, id, _ := subjectForPublication(t)
	subject := fmt.Sprintf("subjects/%d", id)
	const rows = "[{\"number\":1,\"max\":2}]"
	for _, tt := range []struct {
		name, filename, reference, tasks, explanation string
	}{
		{"расширение", "answer.txt", "Закрытое решение", rows, ".tex"},
		{"пустой файл", "empty.tex", "", rows, ".tex"},
		{"кодировка", "answer.tex", "\xff\xfe", rows, "UTF-8"},
		{"повтор в эталоне", "answer.tex", "\\section*{Задача 1}\n\\paragraph{Задача 1}", rows, "1"},
		{"пустой максимум", "answer.tex", "\\paragraph{Задача 1}", "[{\"number\":1,\"max\":null}]", "1"},
		{"задача эталона без максимума", "answer.tex", "\\paragraph{Задача 3}", rows, "3"},
	} {
		t.Run(tt.name, func(t *testing.T) {
			typ, body := uploadBody(t, map[string]string{"title": tt.name, "statement": "Условия", "tasks": tt.tasks}, "reference", tt.filename, []byte(tt.reference))
			var rejection struct {
				Error string
				Saved bool `json:"draft_saved"`
			}
			if err := json.Unmarshal(teacher.call(t, "POST", subject+"/assignments", typ, body, 400), &rejection); err != nil {
				t.Fatal(err)
			}
			if !rejection.Saved || !strings.Contains(rejection.Error, tt.explanation) {
				t.Fatalf("ответ об отказе: %+v", rejection)
			}
			var result struct {
				Draft struct {
					Title, Statement, Tasks, Problem string
					Filename                         string `json:"reference_name"`
					File                             []byte `json:"reference_data"`
				}
			}
			if err := json.Unmarshal(teacher.get(t, subject+"/assignment-draft", 200), &result); err != nil {
				t.Fatal(err)
			}
			d := result.Draft
			if d.Title != tt.name || d.Statement != "Условия" || d.Tasks != tt.tasks || d.Filename != tt.filename || d.File == nil || string(d.File) != tt.reference || d.Problem != rejection.Error {
				t.Fatal("восстановленная форма не соответствует отклонённой попытке")
			}
			var listing struct {
				Assignments []listed
				HasDraft    bool `json:"has_assignment_draft"`
			}
			if err := json.Unmarshal(teacher.get(t, subject, 200), &listing); err != nil || len(listing.Assignments) != 0 || !listing.HasDraft {
				t.Fatalf("в карточке предмета должна быть ссылка на черновик и пустой список публикаций: %+v %v", listing, err)
			}
		})
	}
	fixed := "\\section*{Задача 1} Ответ: $2$."
	typ, body := uploadBody(t, map[string]string{"title": "Проверка", "statement": "Условия", "tasks": rows}, "reference", "answer.tex", []byte(fixed))
	var published struct{ ID int }
	if err := json.Unmarshal(teacher.call(t, "POST", subject+"/assignments", typ, body, 201), &published); err != nil {
		t.Fatal(err)
	}
	if ref := teacher.get(t, fmt.Sprintf("assignments/%d/reference", published.ID), 200); string(ref) != fixed {
		t.Fatal("опубликована неверная версия эталона")
	}
	assertNoAssignmentDraft(t, teacher, subject)
}

func assertNoAssignmentDraft(t *testing.T, who actor, subject string) {
	t.Helper()
	var body map[string]json.RawMessage
	if err := json.Unmarshal(who.get(t, subject+"/assignment-draft", 200), &body); err != nil || string(body["draft"]) != "null" {
		t.Fatalf("ожидалась пустая форма: %v", err)
	}
}

func TestAssignmentDraftAccessIsLimitedToItsAuthorAndSubject(t *testing.T) {
	app, teacher, dir, id, code := subjectForPublication(t)
	subject := fmt.Sprintf("subjects/%d", id)
	const privateTitle = "Контрольная преподавателя"
	typ, body := uploadBody(t, map[string]string{"title": privateTitle, "statement": "Условия", "tasks": "[{\"number\":1}]"}, "reference", "ref.tex", []byte("PRIVATE-REFERENCE"))
	teacher.call(t, "POST", subject+"/assignments", typ, body, 400)
	other := newActor(teacher.url)
	other.get(t, subject+"/assignment-draft", 401)
	registerTestUser(t, other, dir, "draft-reader", "Учебный Участник", "01")
	sendFields(t, other, "subjects/join", map[string]string{"code": code}, 200)
	if data := other.get(t, subject, 200); bytes.Contains(data, []byte(privateTitle)) || bytes.Contains(data, []byte("has_assignment_draft")) {
		t.Fatal("студенту раскрыты сведения о черновике")
	}
	other.get(t, subject+"/assignment-draft", 403)
	if _, err := app.db.Exec("UPDATE users SET role='teacher' WHERE login='draft-reader'"); err != nil {
		t.Fatal(err)
	}
	other.get(t, subject+"/assignment-draft", 403)
	if _, err := app.db.Exec("INSERT INTO subject_teachers SELECT ?,id FROM users WHERE login='draft-reader'", id); err != nil {
		t.Fatal(err)
	}
	assertNoAssignmentDraft(t, other, subject)
	second := sendFields(t, teacher, "subjects", map[string]string{"title": "Другой предмет"}, 201)
	assertNoAssignmentDraft(t, teacher, fmt.Sprintf("subjects/%d", int(second["id"].(float64))))
}

func TestReferenceTaskHeadings(t *testing.T) {
	_, teacher, _, id, _ := subjectForPublication(t)
	endpoint := fmt.Sprintf("subjects/%d/assignments", id)
	const rows = "[{\"number\":1,\"max\":2},{\"number\":2,\"max\":1}]"
	for _, tt := range []struct {
		name, reference string
		status          int
	}{
		{"произвольный текст", "Следует из решения задачи 7. $x=1$.", 201},
		{"заголовки и комментарий", "% \\paragraph{Задача 1}\n\\section*{Задача 1} $x=2$.\n\\paragraph{Задача 2} Ответ.", 201},
		{"дословные примеры", "\\verb|\\section{Задача 1}| \\begin{verbatim}\\paragraph{Задача 1}\\end{verbatim}\n\\section{Задача 1}", 201},
		{"ссылка в тексте", "\\section*{Задача 1}\nСм. задачу 1. Следует из задачи 2.", 201},
		{"дублирующий заголовок", "\\section*{Задача~№~01. Сумма}\\subsection{Задача 1}", 400},
		{"дублирующий пункт", "\\item[Задача 2] Ответ.\nЗадача 2. Второй ответ.", 400},
		{"подзадачи", "\\section{Задача 1}\n\\paragraph{Задача 1.1}\n\\paragraph{Задача 1.2}", 201},
		{"дробный префикс", "Задача 1.2\nЗадача 2\nЗадача 2", 400},
		{"команда и заголовок", "\\task{2}\nЗадача 2. Ответ.", 400},
		{"дословный текст в начале строки", "\\verb|Пример| Задача 3", 201},
		{"в эталоне нет максимума", "\\paragraph{Задача 3}", 400},
	} {
		t.Run(tt.name, func(t *testing.T) {
			typ, body := uploadBody(t, map[string]string{"title": tt.name, "statement": "Условия", "tasks": rows}, "reference", "answers.tex", []byte(tt.reference))
			teacher.call(t, "POST", endpoint, typ, body, tt.status)
		})
	}
}

func TestPublicationUsesMultipartFields(t *testing.T) {
	_, teacher, _, id, _ := subjectForPublication(t)
	fields := map[string]string{"title": "Сумма", "statement": "Условия", "tasks": "[{\"number\":1,\"max\":1}]"}
	typ, body := uploadBody(t, fields, "reference", "answer.tex", []byte("Ответ"))
	endpoint := fmt.Sprintf("subjects/%d/assignments?tasks=invalid", id)
	teacher.call(t, "POST", endpoint, typ, body, 201)
}

func TestOlderFormCannotOverwriteANewerAssignmentDraft(t *testing.T) {
	app, teacher, _, id, _ := subjectForPublication(t)
	subject := fmt.Sprintf("subjects/%d", id)
	fields := map[string]string{"title": "Первый вариант", "statement": "Условия", "tasks": "[{\"number\":1}]", "draft_version": ""}
	attempt := func(code int) map[string]any {
		t.Helper()
		typ, body := uploadBody(t, fields, "reference", "answer.tex", []byte("Ответ"))
		var reply map[string]any
		if err := json.Unmarshal(teacher.call(t, "POST", subject+"/assignments", typ, body, code), &reply); err != nil {
			t.Fatal(err)
		}
		return reply
	}
	first := attempt(400)
	version, ok := first["draft_version"].(string)
	if !ok || version == "" {
		t.Fatal("ответ не содержит версию черновика")
	}
	fields["draft_version"] = version
	fields["title"] = "Новый вариант"
	attempt(400)
	fields["title"] = "Устаревший вариант"
	attempt(409)
	fields["tasks"] = "[{\"number\":1,\"max\":1}]"
	attempt(409)
	if files, err := os.ReadDir(app.files); err != nil || len(files) != 0 {
		t.Fatalf("после конфликта не должно остаться файлов эталона: %v, %v", files, err)
	}
	if data := teacher.get(t, subject+"/assignment-draft", 200); !bytes.Contains(data, []byte("Новый вариант")) {
		t.Fatal("устаревшая форма заменила или удалила черновик")
	}
}

func TestOversizeReferenceKeepsDraftFieldsForReplacement(t *testing.T) {
	_, teacher, _, id, _ := subjectForPublication(t)
	subject := fmt.Sprintf("subjects/%d", id)
	fields := map[string]string{"title": "Сохранённое название", "statement": "Условия", "tasks": "[{\"number\":1,\"max\":1}]"}
	for _, nameOnly := range []bool{false, true} {
		name, file := "large.tex", bytes.Repeat([]byte("X"), 262145)
		if nameOnly {
			// Пустая часть с filename="" читается как поле формы, без файла.
			fields["oversize_reference"] = name
			name, file = "", nil
		}
		typ, body := uploadBody(t, fields, "reference", name, file)
		teacher.call(t, "POST", subject+"/assignments", typ, body, 413)
		var result struct {
			Draft struct {
				Title string
				Name  string `json:"reference_name"`
				Data  []byte `json:"reference_data"`
			}
		}
		if err := json.Unmarshal(teacher.get(t, subject+"/assignment-draft", 200), &result); err != nil {
			t.Fatal(err)
		}
		if result.Draft.Title != fields["title"] || result.Draft.Name != "large.tex" || result.Draft.Data != nil {
			t.Fatal("для слишком большого файла должны храниться название задания и имя файла")
		}
	}
}
