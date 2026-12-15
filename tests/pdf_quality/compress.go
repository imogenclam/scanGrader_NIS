//go:build ignore

// Проверка PDF-01. Запускать из корня комплекта с отдельным каталогом результата.
package main

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"os"
	"path/filepath"
	"strings"

	"scangrader/internal/pdf"
)

type operation struct {
	File         string `json:"file"`
	SourceBefore string `json:"source_sha256_before"`
	SourceAfter  string `json:"source_sha256_after"`
	Accepted     bool   `json:"compression_accepted"`
}

func digest(path string) (string, error) {
	f, err := os.Open(path)
	if err != nil {
		return "", err
	}
	defer f.Close()
	h := sha256.New()
	if _, err := io.Copy(h, f); err != nil {
		return "", err
	}
	return hex.EncodeToString(h.Sum(nil)), nil
}

func run(source, output string) error {
	entries, err := os.ReadDir(source)
	if err != nil {
		return err
	}
	// Свежий каталог исключает принятие копии, оставшейся от прошлого прогона.
	if err := os.Mkdir(output, 0700); err != nil {
		return err
	}
	var rows []operation
	for _, entry := range entries {
		if !entry.Type().IsRegular() || !strings.EqualFold(filepath.Ext(entry.Name()), ".pdf") {
			continue
		}
		src := filepath.Join(source, entry.Name())
		before, err := digest(src)
		if err != nil {
			return err
		}
		ok := pdf.Compress(src, filepath.Join(output, entry.Name()))
		after, err := digest(src)
		if err != nil {
			return err
		}
		rows = append(rows, operation{entry.Name(), before, after, ok})
	}
	if len(rows) < 5 {
		return fmt.Errorf("получено %d PDF, требуется не менее пяти", len(rows))
	}
	result, err := json.MarshalIndent(rows, "", "  ")
	if err != nil {
		return err
	}
	if err = os.WriteFile(filepath.Join(output, "compression.json"), result, 0600); err != nil {
		return err
	}
	for _, row := range rows {
		if !row.Accepted || row.SourceBefore != row.SourceAfter {
			return fmt.Errorf("%s: копия не принята или изменился исходник", row.File)
		}
	}
	return nil
}

func main() {
	pdf.ServePDFHelper()
	if len(os.Args) != 3 {
		log.Fatal("Укажите каталог исходных PDF и путь к новому каталогу рабочих копий.")
	}
	if err := run(os.Args[1], os.Args[2]); err != nil {
		log.Fatal(err)
	}
}
