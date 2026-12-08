package ai

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"net/http"
	"os"
	"strings"
	"time"
)

const ocrAttempts = 5

type OCRClient struct {
	Endpoint string
	APIKey   string
	FolderID string
	Model    string
	HTTP     *http.Client
	vision   *ChatClient
}

func newOCRClient(endpoint, key, folder, model string) *OCRClient {
	if !serviceURL(endpoint) || key == "" || model == "" {
		return nil
	}
	return &OCRClient{
		Endpoint: endpoint,
		APIKey:   key,
		FolderID: folder,
		Model:    model,
		HTTP:     &http.Client{Timeout: 90 * time.Second},
	}
}

func (y *OCRClient) ocrPage(ctx context.Context, imagePath string) (string, error) {
	if y.vision != nil {
		return y.vision.transcribePage(ctx, imagePath)
	}
	raw, err := os.ReadFile(imagePath)
	if err != nil {
		return "", err
	}
	mime := "image/jpeg"
	if strings.HasSuffix(strings.ToLower(imagePath), ".png") {
		mime = "image/png"
	}
	body, err := json.Marshal(map[string]any{
		"mimeType":      mime,
		"languageCodes": []string{"ru", "en"},
		"model":         y.Model,
		"content":       base64.StdEncoding.EncodeToString(raw),
	})
	if err != nil {
		return "", err
	}

	policy := retryAnyFailure
	policy.attempts = ocrAttempts
	header := map[string]string{"Authorization": "Api-Key " + y.APIKey}
	if y.FolderID != "" {
		header["x-folder-id"] = y.FolderID
	}
	status, data, err := policy.do(ctx, func(ctx context.Context) (int, []byte, error) {
		return postJSON(ctx, y.HTTP, y.Endpoint, body, header)
	})
	if err != nil {
		return "", err
	}
	if status != http.StatusOK {
		return "", fmt.Errorf("OCR: HTTP %d: %w", status, serviceFailure(status))
	}
	var env struct {
		Result struct {
			TextAnnotation struct {
				FullText string `json:"fullText"`
			} `json:"textAnnotation"`
		} `json:"result"`
	}
	if err := json.Unmarshal(data, &env); err != nil {
		return "", fmt.Errorf("OCR: %w", errInvalidReply)
	}
	return strings.TrimSpace(env.Result.TextAnnotation.FullText), nil
}

func (y *OCRClient) TranscribeSubmission(ctx context.Context, images []string) (string, error) {
	if y == nil {
		return "", ErrNotConfigured
	}
	if len(images) == 0 {
		return "", ErrNoPages
	}
	out := eachPage("OCR страниц", len(images), 2, func(i int) (string, error) {
		return y.ocrPage(ctx, images[i])
	})

	var sb strings.Builder
	for i, r := range out {
		fmt.Fprintf(&sb, "\n--- Страница %d ---\n", i+1)
		if r.err != nil {
			return "", fmt.Errorf("страница %d: %w", i+1, r.err)
		}
		if strings.TrimSpace(r.text) == "" {
			return "", fmt.Errorf("страница %d: %w", i+1, errUnreadable)
		}
		sb.WriteString(r.text)
		sb.WriteString("\n")
	}
	return strings.TrimSpace(sb.String()), nil
}
