package pdf

import (
	"bytes"
	"context"
	"crypto/sha256"
	"errors"
	"image"
	"image/color"
	"image/jpeg"
	"image/png"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"github.com/pdfcpu/pdfcpu/pkg/api"
)

// Редкая тонкая запись на белой странице и полностью однотонный лист.
func studentScan(t *testing.T, written bool) []byte {
	t.Helper()
	im := image.NewGray(image.Rect(0, 0, 360, 300))
	for i := range im.Pix {
		im.Pix[i] = 255
	}
	if written {
		for i := 0; i < 23; i++ {
			im.SetGray(113+i, 87+i, color.Gray{Y: 20})
		}
	}
	var b bytes.Buffer
	if err := png.Encode(&b, im); err != nil {
		t.Fatal(err)
	}
	return b.Bytes()
}

func assignmentScan(t *testing.T, pages ...[]byte) string {
	t.Helper()
	var readers []io.Reader
	for _, page := range pages {
		readers = append(readers, bytes.NewReader(page))
	}
	name := filepath.Join(t.TempDir(), "exercise.pdf")
	f, err := os.Create(name)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	if err := api.ImportImages(nil, f, readers, nil, nil); err != nil {
		t.Fatal(err)
	}
	return name
}

func TestUploadReportsBlankPagesAndKeepsSparseHandwriting(t *testing.T) {
	white, handwriting := studentScan(t, false), studentScan(t, true)
	name := assignmentScan(t, white, handwriting, white)
	report, err := checkPDFInHelper(t.Context(), name)
	if err != nil || report.Pages != 3 || report.ImagePages != 1 || !slices.Equal(report.Bad, []int{1, 3}) {
		t.Fatalf("результат разбора по страницам: %+v, %v", report, err)
	}
	rejected, _ := SubmitPDFStats()
	problem := Check(context.Background(), name)
	if problem == nil || problem.Code != http.StatusUnprocessableEntity || !strings.Contains(problem.Error(), "1, 3") {
		t.Fatalf("ответ учащемуся для пустых страниц: %v", problem)
	}
	after, _ := SubmitPDFStats()
	if after != rejected+1 {
		t.Fatalf("счётчик отклонённых сдач: %d → %d", rejected, after)
	}
}

func TestUploadPageLimitAcceptsFiveAndPreservesOriginal(t *testing.T) {
	page := studentScan(t, true)
	pages := make([][]byte, 0, MaxPages+1)
	for range MaxPages {
		pages = append(pages, page)
	}
	name := assignmentScan(t, pages...)
	before, err := os.ReadFile(name)
	if err != nil {
		t.Fatal(err)
	}
	if problem := Check(context.Background(), name); problem != nil {
		t.Fatal(problem)
	}
	after, err := os.ReadFile(name)
	if err != nil || sha256.Sum256(before) != sha256.Sum256(after) {
		t.Fatal("исходный PDF изменён")
	}
	over := assignmentScan(t, append(pages, page)...)
	if _, err := checkPDFInHelper(t.Context(), over); !errors.Is(err, errPDFTooMany) {
		t.Fatal("не обнаружено превышение числа страниц", err)
	}
	problem := Check(context.Background(), over)
	if problem == nil || problem.Code != http.StatusBadRequest || !strings.Contains(problem.Error(), "5") {
		t.Fatalf("ответ для шести страниц: %v", problem)
	}
}

// Читаем результат работы помощника повторно, как при выдаче работы.
func TestWorkingCopyKeepsBothPagesAndOriginalBytes(t *testing.T) {
	var capture bytes.Buffer
	if err := jpeg.Encode(&capture, photo(2400, 1200), &jpeg.Options{Quality: 96}); err != nil {
		t.Fatal(err)
	}
	name := assignmentScan(t, capture.Bytes(), studentScan(t, true))
	original, err := os.ReadFile(name)
	if err != nil {
		t.Fatal(err)
	}
	work := filepath.Join(t.TempDir(), "graded copy.pdf")
	if !Compress(name, work) {
		t.Fatal("помощник не записал рабочую копию")
	}
	compacted, err := os.ReadFile(work)
	if err != nil || len(compacted) >= len(original) {
		t.Fatalf("рабочая копия: %v, длины %d/%d", err, len(compacted), len(original))
	}
	report, err := checkPDFInHelper(t.Context(), work)
	if err != nil || report.Pages != 2 || report.ImagePages != 2 || len(report.Bad) != 0 {
		t.Fatalf("после сжатия не читаются обе страницы: %+v %v", report, err)
	}
	if Compress(name, name) {
		t.Fatal("помощник заменил оригинал рабочей копией")
	}
	after, err := os.ReadFile(name)
	if err != nil || !bytes.Equal(after, original) {
		t.Fatal("изменились исходные байты")
	}
}
