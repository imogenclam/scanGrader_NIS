package server

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func subjectForPublication(t *testing.T) (*App, actor, string, int, string) {
	t.Helper()
	a, teacher, dir := accountSite(t)
	password, err := a.SeedTeacher()
	if err != nil {
		t.Fatal(err)
	}
	sendFields(t, teacher, "login", map[string]string{"login": "teacher", "password": password}, 200)
	response := sendFields(t, teacher, "subjects", map[string]string{"title": "Разбор письменных решений"}, 201)
	id := int(response["id"].(float64))
	return a, teacher, dir, id, response["invite_code"].(string)
}

func TestPublicationErrorsLeaveNoAssignmentOrReference(t *testing.T) {
	a, teacher, _, id, _ := subjectForPublication(t)
	endpoint := fmt.Sprintf("subjects/%d/assignments", id)
	const tasks = "[{\"number\":1,\"max\":2}]"
	for _, tt := range []struct {
		label, title, rows, filename string
		data                         []byte
		status                       int
	}{
		{"нет названия", " ", tasks, "answer.tex", []byte("ответ"), 400},
		{"повтор номера", "Тема", "[{\"number\":2,\"max\":1},{\"number\":2,\"max\":2}]", "answer.tex", []byte("ответ"), 400},
		{"пустой список задач", "Тема", "[]", "answer.tex", []byte("ответ"), 400},
		{"неверная структура задач", "Тема", "текст", "answer.tex", []byte("ответ"), 400},
		{"не текстовый эталон", "Тема", tasks, "answer.pdf", []byte("ответ"), 400},
		{"пустой эталон", "Тема", tasks, "answer.tex", nil, 400},
		{"неверная кодировка", "Тема", tasks, "answer.tex", []byte{0xff, 0xfe}, 400},
		{"больше лимита эталона", "Тема", tasks, "answer.tex", bytes.Repeat([]byte("x"), (256<<10)+1), 413},
	} {
		t.Run(tt.label, func(t *testing.T) {
			typ, body := uploadBody(t, map[string]string{"title": tt.title, "statement": "Дайте ответ.", "tasks": tt.rows}, "reference", tt.filename, tt.data)
			teacher.call(t, "POST", endpoint, typ, body, tt.status)
		})
	}
	var count int
	if err := a.db.QueryRow("SELECT count(*) FROM assignments").Scan(&count); err != nil || count != 0 {
		t.Fatalf("после отказа сохранено заданий %d, %v", count, err)
	}
	files, err := os.ReadDir(a.files)
	if err != nil || len(files) != 0 {
		t.Fatalf("после отказов остались файлы: %v %v", files, err)
	}
	typ, body := uploadBody(t, map[string]string{"title": "Зачётная задача", "statement": "Дайте ответ.", "tasks": tasks}, "reference", "answer.tex", []byte("ответ"))
	teacher.call(t, "POST", endpoint, typ, body, 201)
}

func TestSubjectContentsAndProfileAfterJoining(t *testing.T) {
	a, teacher, dir, id, code := subjectForPublication(t)
	student := newActor(teacher.url)
	registerTestUser(t, student, dir, "math-learner", "Ученик Тестовый", "Группа-1")
	endpoint := fmt.Sprintf("subjects/%d", id)
	student.get(t, endpoint, 403)
	if err := a.ApproveTeacher(context.Background(), "math-learner"); err == nil {
		t.Fatal("учётная запись без заявки получила права преподавателя")
	}
	var before map[string]any
	if err := json.Unmarshal(student.get(t, "profile", 200), &before); err != nil {
		t.Fatal(err)
	}
	student.json(t, "PUT", "profile", fmt.Sprintf("{\"full_name\":%q,\"group\":\"1\"}", strings.Repeat("Я", 121)), 400)
	if changed := student.get(t, "profile", 200); !bytes.Contains(changed, []byte("Ученик Тестовый")) {
		t.Fatal("невалидное обновление изменило профиль")
	}
	sendFields(t, teacher, "subjects/join", map[string]string{"code": code}, 403)
	sendFields(t, student, "subjects/join", map[string]string{"code": " " + strings.ToLower(code) + " "}, 200)
	for _, title := range []string{"Первое", "Второе"} {
		typ, payload := uploadBody(t, map[string]string{"title": title, "statement": "Сравните решения.", "tasks": "[{\"number\":1,\"max\":1}]"}, "reference", "answer.tex", []byte("решение"))
		teacher.call(t, "POST", endpoint+"/assignments", typ, payload, 201)
	}
	for _, who := range []struct {
		actor    actor
		wantCode bool
	}{{teacher, true}, {student, false}} {
		var result struct {
			Subject struct {
				Code string `json:"invite_code"`
			}
			Assignments []struct {
				ID    int
				Title string
			}
		}
		if err := json.Unmarshal(who.actor.get(t, endpoint, 200), &result); err != nil {
			t.Fatal(err)
		}
		if (result.Subject.Code == code) != who.wantCode || len(result.Assignments) != 2 {
			t.Fatalf("выдача данных предмета нарушена: %+v", result)
		}
		names := map[string]bool{}
		for _, row := range result.Assignments {
			if row.ID < 1 {
				t.Fatal("неверный номер задания")
			}
			names[row.Title] = true
		}
		if !names["Первое"] || !names["Второе"] {
			t.Fatal("состав заданий не совпал")
		}
	}
	var listing []map[string]any
	if err := json.Unmarshal(student.get(t, "subjects", 200), &listing); err != nil || len(listing) != 1 {
		t.Fatalf("предметы учащегося: %+v %v", listing, err)
	}
	if listing[0]["invite_code"] == code {
		t.Fatal("учащемуся выдан код приглашения")
	}
	if before["full_name"] != "Ученик Тестовый" {
		t.Fatal("профиль учащегося не совпал с регистрацией")
	}
}

func TestInvalidRegistrationExplainsTheFieldBeforeSendingMail(t *testing.T) {
	a, visitor, dir := accountSite(t)
	for _, tc := range []struct{ label, field, value string }{
		{"короткий логин", "login", "Ж"},
		{"зарезервированный префикс", "login", "DeletedExample"},
		{"неверный адрес", "email", "без-домена"},
		{"временный почтовый домен", "email", "student@group.mailinator.com"},
		{"пароль длиннее лимита bcrypt в байтах", "password", strings.Repeat("Я", 37)},
		{"неполное имя", "full_name", "Я"},
		{"слишком короткая заявка преподавателя", "teacher_note", "А"},
		{"слишком длинная заявка преподавателя", "teacher_note", strings.Repeat("Я", 501)},
	} {
		t.Run(tc.label, func(t *testing.T) {
			fields := map[string]string{"login": "candidate", "email": "candidate@example.org", "password": "ordinary-fixture", "full_name": "Тестовый Ученик", "requested_role": "teacher", "teacher_note": "Учебная кафедра"}
			fields[tc.field] = tc.value
			response := sendFields(t, visitor, "register", fields, 400)
			if response["field"] != tc.field || response["success"] != false || response["message"] == "" {
				t.Fatalf("неверное поле в ответе: %+v", response)
			}
		})
	}
	var challenges int
	if err := a.db.QueryRow("SELECT count(*) FROM email_verifications").Scan(&challenges); err != nil || challenges != 0 {
		t.Fatal("для ошибочной анкеты создан код подтверждения", err)
	}
	files, err := os.ReadDir(filepath.Join(dir, "mail"))
	if err != nil && !os.IsNotExist(err) || len(files) != 0 {
		t.Fatal("для ошибочной анкеты сохранена почта", err)
	}
}
