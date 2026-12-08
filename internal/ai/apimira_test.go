package ai

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"image/jpeg"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"scangrader/internal/grading"
)

func miraSettings(t *testing.T) {
	t.Helper()
	for _, name := range []string{"SG_MODEL_URL", "SG_MODEL_NAME", "SG_MODEL_KEY", "SG_OCR_URL", "SG_OCR_KEY", "SG_OCR_MODEL", "SG_OCR_FOLDER", "APIMIRA_MODEL"} {
		t.Setenv(name, "")
	}
	t.Setenv("APIMIRA_KEY", "fixture-key")
}

func TestAPIMiraReadsRenderedPageAndGradesTranscript(t *testing.T) {
	miraSettings(t)
	p := FromEnv()
	if p == nil {
		t.Fatal("одного ключа APIMira должно хватить для чтения и оценки")
	}
	requireRenderer(t)
	scan, err := os.ReadFile(filepath.Join("testdata", "addition.pdf"))
	if err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(t.TempDir(), "scan.pdf")
	if err := os.WriteFile(path, scan, 0600); err != nil {
		t.Fatal(err)
	}
	const transcript = "Задача 1. $2+2=4$"
	const reference = "Эталон: четыре"
	var reads, grades int
	hc := &http.Client{Transport: roundTrip(func(req *http.Request) (*http.Response, error) {
		if req.URL.String() != "https://apimira.com/v1/chat/completions" || req.Header.Get("Authorization") != "Bearer fixture-key" {
			return nil, errors.New("неверный адрес или авторизация APIMira")
		}
		var body struct {
			Model    string
			Messages []struct {
				Role    string
				Content json.RawMessage
			}
		}
		if err := json.NewDecoder(req.Body).Decode(&body); err != nil {
			return nil, err
		}
		if body.Model != "anthropic/claude-sonnet-4.6" || len(body.Messages) != 2 || body.Messages[1].Role != "user" {
			return nil, errors.New("неверный запрос к модели")
		}
		system, user := string(body.Messages[0].Content), body.Messages[1].Content
		if bytes.HasPrefix(user, []byte("[")) {
			var parts []struct {
				Type, Text string
				ImageURL   struct{ URL string } `json:"image_url"`
			}
			if err := json.Unmarshal(user, &parts); err != nil || len(parts) != 2 || parts[0].Type != "text" || parts[0].Text == "" || parts[1].Type != "image_url" || strings.Contains(system, reference) {
				return nil, errors.New("неверные поля запроса OCR")
			}
			encoded, ok := strings.CutPrefix(parts[1].ImageURL.URL, "data:image/jpeg;base64,")
			imageBytes, err := base64.StdEncoding.DecodeString(encoded)
			if !ok || err != nil {
				return nil, errors.New("страница PDF должна быть передана как JPEG")
			}
			if _, err := jpeg.DecodeConfig(bytes.NewReader(imageBytes)); err != nil {
				return nil, err
			}
			reads++
			return localJSONResponse(modelReply(transcript)), nil
		}
		if !strings.Contains(system, reference) || !bytes.Contains(user, []byte(transcript)) {
			return nil, errors.New("в оценку не переданы расшифровка и эталон")
		}
		grades++
		return localJSONResponse(modelReply(`{"grades":[{"number":1,"score":1,"comment":"Верно"}]}`)), nil
	})}
	p.Chat.HTTP, p.OCR.HTTP = hc, hc
	tasks := []grading.Task{{Number: 1, Max: 1}}
	for range 2 {
		got, err := p.Review(context.Background(), path, "Арифметика", "Сложите", reference, tasks)
		if err != nil || len(got) != 1 || got[0].Score == nil || *got[0].Score != 1 {
			t.Fatalf("ожидался 1 балл, получено %v, %v", got, err)
		}
	}
	if reads != 1 || grades != 2 {
		t.Fatalf("повторная оценка должна использовать сохранённую расшифровку: OCR %d, оценка %d", reads, grades)
	}
}

func TestAPIMiraConfigurationRespectsExplicitEndpoints(t *testing.T) {
	miraSettings(t)
	t.Setenv("SG_MODEL_URL", "https://other.invalid/v1")
	if FromEnv() != nil {
		t.Fatal("ключ APIMira не должен уходить на другой адрес")
	}
	t.Setenv("APIMIRA_KEY", "")
	t.Setenv("SG_MODEL_URL", "https://apimira.com/v1/")
	t.Setenv("SG_MODEL_NAME", "vision-test")
	t.Setenv("SG_MODEL_KEY", "project-key")
	if p := FromEnv(); p == nil || p.OCR.Model != "vision-test" || p.Chat.Model != "vision-test" {
		t.Fatal("общая модель должна читаться из явных настроек Scan Grader")
	}
	t.Setenv("SG_OCR_URL", "https://ocr.invalid/read")
	if FromEnv() != nil {
		t.Fatal("незавершённая отдельная настройка OCR должна отключать автоматическую проверку")
	}
	t.Setenv("SG_OCR_MODEL", "reader")
	t.Setenv("SG_OCR_KEY", "reader-key")
	if p := FromEnv(); p == nil || p.OCR.Model != "reader" || p.OCR.Endpoint != "https://ocr.invalid/read" {
		t.Fatal("явная настройка отдельного OCR должна сохраняться")
	}
}

func TestAPIMiraRejectsUnreadableAndTruncatedPages(t *testing.T) {
	miraSettings(t)
	p := FromEnv()
	if p == nil {
		t.Fatal("APIMira OCR не настроился")
	}
	path := filepath.Join(t.TempDir(), "page.png")
	if err := os.WriteFile(path, []byte("\x89PNG\r\n\x1a\n"), 0600); err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct {
		finish, content string
		cause           error
	}{
		{"stop", "[НЕРАЗБОРЧИВО]", errUnreadable},
		{"stop", " ", errUnreadable},
		{"length", "$x=2", errInvalidReply},
	} {
		t.Run(tc.finish+tc.content, func(t *testing.T) {
			hc := &http.Client{Transport: roundTrip(func(*http.Request) (*http.Response, error) {
				body := fmt.Sprintf(`{"choices":[{"finish_reason":%q,"message":{"content":%q}}]}`, tc.finish, tc.content)
				return localJSONResponse(body), nil
			})}
			p.Chat.HTTP, p.OCR.HTTP = hc, hc
			got, err := p.OCR.TranscribeSubmission(context.Background(), []string{path})
			if got != "" || !errors.Is(err, tc.cause) {
				t.Fatalf("неполная страница принята: %q %v", got, err)
			}
		})
	}
}
