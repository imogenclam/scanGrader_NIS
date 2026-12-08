package server

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"scangrader/internal/ai"
	"scangrader/internal/grading"
)

// The queue writes to SQLite. Two local HTTP endpoints return controlled OCR and grading replies.
func TestAcceptanceFailuresAndProcessingLog(t *testing.T) {
	app, _ := setupQueue(t)
	ctx := t.Context()
	if _, err := app.db.Exec("INSERT INTO subject_students VALUES(1,2); INSERT INTO subject_teachers VALUES(1,1); UPDATE users SET full_name='PRIVATE-S2-NAME',group_number='PRIVATE-S2-GROUP' WHERE id=2"); err != nil {
		t.Fatal(err)
	}
	logfile, err := os.CreateTemp(t.TempDir(), "worker-*.jsonl")
	if err != nil {
		t.Fatal(err)
	}
	previous := slog.Default()
	slog.SetDefault(slog.New(slog.NewJSONHandler(logfile, nil)))
	defer func() { slog.SetDefault(previous); logfile.Close() }()
	site := httptest.NewServer(app.Routes(http.NotFoundHandler()))
	defer site.Close()
	teacher, student := newActor(site.URL), newActor(site.URL)
	endpoint, err := url.Parse(site.URL)
	if err != nil {
		t.Fatal(err)
	}
	for id, client := range []actor{teacher, student} {
		token, err := newSession(ctx, app.db, id+1, "")
		if err != nil {
			t.Fatal(err)
		}
		client.client.Jar.SetCookies(endpoint, []*http.Cookie{{Name: sessionCookie, Value: token, Path: "/"}})
	}
	original, err := os.ReadFile(filepath.Join(app.files, "work.pdf"))
	if err != nil {
		t.Fatal(err)
	}
	cases := []struct{ outcome, reason string }{
		{"ok", ""}, {"ok", ""}, {"ok", ""}, {"ok", ""}, {"ok", ""},
		{"timeout", "время ожидания"}, {"quota", "лимит обращений"}, {"unavailable", "недоступен"},
		{"unreadable", "прочитать"}, {"malformed", "формате"}, {"range", "балл"},
	}
	expected := make(map[int]string)
	for index, scenario := range cases {
		id := index + 1
		t.Run(fmt.Sprintf("%02d_%s", id, scenario.outcome), func(t *testing.T) {
			if id > 1 {
				if _, err := app.db.Exec("INSERT INTO assignments(id,subject_id,title,statement,tasks,reference_file,reference_version) SELECT ?,subject_id,title,statement,tasks,reference_file,reference_version FROM assignments WHERE id=1", id); err != nil {
					t.Fatal(err)
				}
				if _, err := app.db.Exec("INSERT INTO submissions(id,assignment_id,student_id,pdf_file,reference_version) SELECT ?,?,student_id,pdf_file,reference_version FROM submissions WHERE id=1", id, id); err != nil {
					t.Fatal(err)
				}
			}
			fake := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				body, err := io.ReadAll(r.Body)
				if err != nil || bytes.Contains(body, []byte("PRIVATE-S2-NAME")) || bytes.Contains(body, []byte("PRIVATE-S2-GROUP")) {
					t.Error("запрос адаптера содержит сведения из профиля либо не читается")
				}
				if r.URL.Path == "/ocr" {
					io.WriteString(w, `{"result":{"textAnnotation":{"fullText":"PRIVATE-OCR-TRANSCRIPT 2 + 2 = 4"}}}`)
					return
				}
				reply := `{"grades":[{"number":1,"score":1,"comment":"PRIVATE-GRADE-COMMENT"}]}`
				switch scenario.outcome {
				case "quota", "unavailable":
					code := http.StatusTooManyRequests
					if scenario.outcome == "unavailable" {
						code = http.StatusServiceUnavailable
					}
					http.Error(w, "PRIVATE-PROVIDER-BODY", code)
					return
				case "unreadable":
					reply = `{"manual":true}`
				case "malformed":
					reply = "PRIVATE-PROVIDER-BODY"
				case "range":
					reply = `{"grades":[{"number":1,"score":1.2,"comment":"PRIVATE-GRADE-COMMENT"}]}`
				}
				json.NewEncoder(w).Encode(map[string]any{"choices": []any{map[string]any{"message": map[string]string{"content": reply}}}})
			}))
			defer fake.Close()
			pipeline := &ai.Pipeline{
				OCR:  &ai.OCRClient{Endpoint: fake.URL + "/ocr", APIKey: "PRIVATE-API-CREDENTIAL", Model: "test-reader", HTTP: fake.Client()},
				Chat: &ai.ChatClient{APIKey: "PRIVATE-API-CREDENTIAL", BaseURL: fake.URL, Model: "test-scorer", HTTP: fake.Client()},
			}
			app.review, app.provenance = pipeline.Review, pipeline.Provenance
			if scenario.outcome == "timeout" {
				app.review = func(context.Context, string, string, string, string, []grading.Task) ([]grading.Grade, error) {
					return nil, context.DeadlineExceeded
				}
			}
			if worked, err := app.next(ctx); !worked || err != nil {
				t.Fatalf("очередь: %v %v", worked, err)
			}
			path := fmt.Sprintf("submissions/%d", id)
			var out struct{ Submission submission }
			if err := json.Unmarshal(teacher.get(t, path, 200), &out); err != nil {
				t.Fatal(err)
			}
			state := "draft"
			if scenario.reason != "" {
				state = "manual"
				if !strings.Contains(out.Submission.Reason, scenario.reason) || len(out.Submission.Draft) != 0 {
					t.Fatalf("ручной исход: %s, %s", out.Submission.Reason, out.Submission.Draft)
				}
			}
			if out.Submission.State != state {
				t.Fatalf("состояние %s вместо %s", out.Submission.State, state)
			}
			expected[id] = state
			if !bytes.Equal(original, student.get(t, path+"/pdf", 200)) {
				t.Fatal("изменился оригинал")
			}
			if row := student.get(t, path, 200); bytes.Contains(row, []byte("\"draft\"")) || bytes.Contains(row, []byte("PRIVATE-GRADE")) {
				t.Fatal("студент получил черновик")
			}
			teacher.json(t, "POST", path+"/approve", `{"grades":[{"number":1,"score":0.7,"comment":"Проверено преподавателем."}]}`, 200)
			if !bytes.Contains(student.get(t, path, 200), []byte(`"score":0.7`)) {
				t.Fatal("автор не получил утверждённый итог")
			}
		})
	}
	if t.Failed() {
		t.FailNow()
	}
	raw, err := os.ReadFile(logfile.Name())
	if err != nil {
		t.Fatal(err)
	}
	if bytes.Contains(raw, []byte("PRIVATE-")) {
		t.Fatal("в журнал попало контрольное содержимое профиля, ключа, ответа или скана")
	}
	starts, ends := make(map[int]int), make(map[int]int)
	scanner := bufio.NewScanner(bytes.NewReader(raw))
	for scanner.Scan() {
		var event struct {
			ID       int             `json:"submission_id"`
			Stage    string          `json:"stage"`
			Status   json.RawMessage `json:"status"`
			Duration *int64          `json:"duration_ms"`
		}
		if err := json.Unmarshal(scanner.Bytes(), &event); err != nil {
			t.Fatal(err)
		}
		if event.Stage != "grading" {
			continue
		}
		var status string
		if err := json.Unmarshal(event.Status, &status); err != nil {
			t.Fatal(err)
		}
		if status == "started" {
			starts[event.ID]++
		} else if status == expected[event.ID] && event.Duration != nil && *event.Duration >= 0 {
			ends[event.ID]++
		}
	}
	if err := scanner.Err(); err != nil {
		t.Fatal(err)
	}
	for id := range expected {
		if starts[id] != 1 || ends[id] != 1 {
			t.Fatalf("сдача %d: записей начала %d, завершения %d", id, starts[id], ends[id])
		}
	}
	t.Log("5 черновиков, 6 ручных исходов, 11 пар событий, 0 утечек контрольных значений")
}
