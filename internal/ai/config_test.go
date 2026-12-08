package ai

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"testing"
	"time"
)

func TestExplicitServiceConfigurationAndPublicProvenance(t *testing.T) {
	settings := map[string]string{
		"SG_OCR_URL": "https://ocr.invalid/read", "SG_OCR_KEY": "secret-ocr", "SG_OCR_MODEL": "ocr-test",
		"SG_MODEL_URL": "https://scorer.invalid/v1", "SG_MODEL_KEY": "secret-grader", "SG_MODEL_NAME": "grader-test",
	}
	for key, value := range settings {
		t.Setenv(key, value)
	}
	t.Setenv("SG_OCR_FOLDER", "")
	t.Setenv("SG_OCR_REVISION", "v2")
	t.Setenv("SG_MODEL_REVISION", "v3")
	for key := range settings {
		t.Run(key, func(t *testing.T) {
			t.Setenv(key, "")
			if FromEnv() != nil {
				t.Fatal("неполная конфигурация разрешила внешний запрос")
			}
		})
	}
	for _, raw := range []string{"", "http://ocr.invalid/read", "https://user:pass@ocr.invalid/read", "https://x.invalid/read?token=abc"} {
		if serviceURL(raw) {
			t.Errorf("недопустимый адрес %q", raw)
		}
	}
	p := FromEnv()
	if p == nil {
		t.Fatal("не прочитана явная конфигурация")
	}
	started := time.Date(2026, 1, 1, 4, 0, 0, 0, time.UTC)
	stamp := p.Provenance("reference-digest", started)
	raw, err := json.Marshal(stamp)
	if err != nil || stamp.OCRModel != "ocr-test" || stamp.GradingModel != "grader-test" ||
		stamp.OCRRevision != "v2" || stamp.GradingRevision != "v3" || stamp.ReferenceSHA256 != "reference-digest" ||
		!stamp.StartedAt.Equal(started) || stamp.PromptSHA256 != fmt.Sprintf("%x", sha256.Sum256([]byte(rubric))) ||
		strings.Contains(string(raw), "secret-") || strings.Contains(string(raw), ".invalid") {
		t.Fatalf("неверный открытый паспорт: %s", raw)
	}
}

func TestManualReasonsCoverSixFailuresAndExcludeProviderPayload(t *testing.T) {
	seen := make(map[string]bool)
	for _, err := range []error{context.DeadlineExceeded, serviceFailure(429), serviceFailure(503), errUnreadable, errInvalidReply, errInvalidGrade} {
		public := ManualReason(errors.Join(err, errors.New("private student text")))
		if seen[public] || strings.Contains(public, "private") {
			t.Fatalf("небезопасная или неоднозначная причина: %q", public)
		}
		seen[public] = true
	}
}
