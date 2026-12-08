package ai

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"

	"scangrader/internal/grading"
)

func TestModelFailuresKeepGradesUnpublishedAndHideProviderMessage(t *testing.T) {
	const diagnostic = "synthetic provider diagnostic"
	for _, tc := range []struct {
		label    string
		status   int
		body     string
		cause    error
		attempts int
	}{
		{"квота", http.StatusTooManyRequests, diagnostic, errQuota, 3},
		{"сервис временно недоступен", http.StatusServiceUnavailable, diagnostic, errUnavailable, 3},
		{"невалидный JSON", 200, diagnostic, errInvalidReply, 1},
		{"ответ без вариантов", 200, "{}", errInvalidReply, 1},
		{"нечитаемое решение", 200, modelReply("{\"manual\":true}"), errUnreadable, 1},
		{"пустая рекомендация", 200, modelReply("ответ отсутствует"), errInvalidReply, 1},
		{"балл за пределами условия", 200, modelReply("{\"grades\":[{\"number\":1,\"score\":4,\"comment\":\"тест\"}]}"), errInvalidGrade, 1},
	} {
		t.Run(tc.label, func(t *testing.T) {
			t.Parallel()
			var attempts atomic.Int32
			client := &ChatClient{Model: "fixture", BaseURL: "https://fixture.invalid", HTTP: &http.Client{Transport: roundTrip(func(r *http.Request) (*http.Response, error) {
				attempts.Add(1)
				return &http.Response{StatusCode: tc.status, Header: make(http.Header), Body: io.NopCloser(strings.NewReader(tc.body))}, nil
			})}}
			grades, err := client.grade(context.Background(), "2+2=4", "Сложение", "Вычислите сумму.", "4", []grading.Task{{Number: 1, Max: 1}})
			if len(grades) != 0 || !errors.Is(err, tc.cause) || int(attempts.Load()) != tc.attempts {
				t.Fatalf("оценок %d, ошибка %v, вызовов %d", len(grades), err, attempts.Load())
			}
			if reason := ManualReason(err); reason == "" || strings.Contains(reason, diagnostic) {
				t.Fatal("диагностика провайдера должна оставаться закрытой")
			}
		})
	}
}

func modelReply(text string) string {
	raw, err := json.Marshal(map[string]any{"choices": []any{map[string]any{"message": map[string]string{"content": text}}}})
	if err != nil {
		panic(err)
	}
	return string(raw)
}

func TestOCRRefusesIncompleteTranscriptionAndSupportsCancellation(t *testing.T) {
	dir := t.TempDir()
	page := filepath.Join(dir, "page.png")
	if err := os.WriteFile(page, []byte("synthetic image marker"), 0600); err != nil {
		t.Fatal(err)
	}
	var sent atomic.Int32
	ocr := newOCRClient("https://fixture.invalid/ocr", "dummy", "", "fixture")
	ocr.HTTP = &http.Client{Transport: roundTrip(func(r *http.Request) (*http.Response, error) {
		sent.Add(1)
		var payload struct{ MimeType string }
		if err := json.NewDecoder(r.Body).Decode(&payload); err != nil || payload.MimeType != "image/png" {
			t.Error("неверный тип страницы", err)
		}
		return &http.Response{StatusCode: 200, Header: make(http.Header), Body: io.NopCloser(strings.NewReader("not-json"))}, nil
	})}
	if got, err := ocr.TranscribeSubmission(context.Background(), []string{page}); got != "" || !errors.Is(err, errInvalidReply) {
		t.Fatalf("невалидный ответ стал расшифровкой: %q %v", got, err)
	}
	if got, err := ocr.TranscribeSubmission(context.Background(), []string{filepath.Join(dir, "absent.png")}); got != "" || err == nil {
		t.Fatal("пропущена отсутствующая страница")
	}
	canceled, stop := context.WithCancel(context.Background())
	stop()
	if got, err := ocr.TranscribeSubmission(canceled, []string{page}); got != "" || !errors.Is(err, context.Canceled) {
		t.Fatalf("отмена вызова OCR: %q %v", got, err)
	}
	if got, err := ocr.TranscribeSubmission(context.Background(), nil); got != "" || !errors.Is(err, ErrNoPages) {
		t.Fatal("не отклонён пустой вход")
	}
	if sent.Load() != 1 {
		t.Fatalf("лишние обращения к адаптеру: %d", sent.Load())
	}
}
