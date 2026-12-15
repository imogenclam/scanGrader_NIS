package server

import (
	"bytes"
	"crypto/rand"
	"database/sql"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strings"
	"unicode/utf8"

	"scangrader/internal/grading"
)

const referenceLimit = 256 << 10

type assignmentDraft struct {
	Title         string `json:"title"`
	Statement     string `json:"statement"`
	Tasks         string `json:"tasks"`
	ReferenceName string `json:"reference_name"`
	ReferenceData []byte `json:"reference_data"`
	Problem       string `json:"problem"`
	Version       string `json:"version"`
}

func (a *App) teachingSubject(r *http.Request, u User) (int, error) {
	id, err := itemID(r)
	if err != nil {
		return 0, err
	}
	if u.Role != "teacher" {
		return 0, reject(403, "Задание доступно преподавателю предмета")
	}
	return id, a.subjectAccess(id, u)
}

func (a *App) assignmentDraft(w http.ResponseWriter, r *http.Request, u User) error {
	id, err := a.teachingSubject(r, u)
	if err != nil {
		return err
	}
	var d assignmentDraft
	var hasFile bool
	err = a.db.QueryRowContext(r.Context(), `SELECT title,statement,tasks,reference_name,reference_data,reference_data IS NOT NULL,problem,version
		FROM assignment_drafts WHERE subject_id=? AND teacher_id=?`, id, u.ID).
		Scan(&d.Title, &d.Statement, &d.Tasks, &d.ReferenceName, &d.ReferenceData, &hasFile, &d.Problem, &d.Version)
	if errors.Is(err, sql.ErrNoRows) {
		writeJSON(w, 200, map[string]any{"draft": nil})
		return nil
	}
	if err != nil {
		return err
	}
	// Драйвер SQLite читает пустой BLOB и SQL NULL как nil.
	if hasFile && d.ReferenceData == nil {
		d.ReferenceData = []byte{}
	}
	writeJSON(w, 200, map[string]any{"draft": d})
	return nil
}

func (d *assignmentDraft) readReference(r *http.Request) error {
	// Форма передаёт только имя слишком большого файла, чтобы сохранить остальные поля.
	if name := r.PostForm.Get("oversize_reference"); name != "" && len(r.MultipartForm.File) == 0 {
		d.ReferenceName = name
		return reject(413, "Выберите файл .tex размером до 256 КиБ.")
	}
	part, problem := oneFile(r, "reference", ".tex", referenceLimit)
	if part == nil {
		return problem
	}
	d.ReferenceName = part.Filename
	if part.Size > referenceLimit {
		return reject(413, "Выберите файл .tex размером до 256 КиБ.")
	}
	f, err := part.Open()
	if err != nil {
		return err
	}
	defer f.Close()
	d.ReferenceData, err = io.ReadAll(f)
	if err != nil {
		return err
	}
	if problem != nil {
		return problem
	}
	if !utf8.Valid(d.ReferenceData) || len(bytes.TrimSpace(d.ReferenceData)) == 0 || bytes.IndexByte(d.ReferenceData, 0) >= 0 {
		return reject(400, "Сохраните эталон .tex как текст в UTF-8.")
	}
	return nil
}

func (d *assignmentDraft) readPublication(r *http.Request) ([]grading.Task, error) {
	d.Title = r.PostForm.Get("title")
	d.Statement = r.PostForm.Get("statement")
	d.Tasks = r.PostForm.Get("tasks")
	// Читаем эталон до проверки полей, чтобы сохранить его при ошибке в форме.
	if err := d.readReference(r); err != nil {
		return nil, err
	}
	title, statement := strings.TrimSpace(d.Title), strings.TrimSpace(d.Statement)
	if title == "" || utf8.RuneCountInString(title) > 160 || statement == "" || utf8.RuneCountInString(statement) > 16000 {
		return nil, reject(400, "Укажите название до 160 знаков и условия до 16000 знаков.")
	}
	var tasks []grading.Task
	if err := json.Unmarshal([]byte(d.Tasks), &tasks); err != nil {
		return nil, reject(400, "Проверьте номера задач и максимальные баллы.")
	}
	if err := grading.ValidateTasks(tasks); err != nil {
		return nil, reject(400, err.Error())
	}
	if err := validateReferenceNumbers(string(d.ReferenceData), tasks); err != nil {
		return nil, err
	}
	return tasks, nil
}

// Форма передаёт версию открытого черновика для защиты от записи из устаревшей вкладки.
// Прежние клиенты API могут публиковать без поля draft_version.
func (a *App) assignmentTransaction(r *http.Request, subjectID, teacherID int) (*sql.Tx, error) {
	tx, err := a.db.BeginTx(r.Context(), nil)
	if err != nil {
		return nil, err
	}
	expected, supplied := r.MultipartForm.Value["draft_version"]
	if !supplied {
		return tx, nil
	}
	var version string
	err = tx.QueryRowContext(r.Context(), "SELECT version FROM assignment_drafts WHERE subject_id=? AND teacher_id=?", subjectID, teacherID).Scan(&version)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		tx.Rollback()
		return nil, err
	}
	if len(expected) != 1 || expected[0] != version {
		tx.Rollback()
		return nil, reject(409, "Черновик изменился. Откройте форму заново, чтобы увидеть актуальную версию.")
	}
	return tx, nil
}

func (a *App) saveRejectedPublication(w http.ResponseWriter, r *http.Request, subjectID, teacherID int, d assignmentDraft, problem *fault) error {
	tx, err := a.assignmentTransaction(r, subjectID, teacherID)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	d.Version = rand.Text()
	_, err = tx.ExecContext(r.Context(), `INSERT INTO assignment_drafts
		(subject_id,teacher_id,title,statement,tasks,reference_name,reference_data,problem,version) VALUES (?,?,?,?,?,?,?,?,?)
		ON CONFLICT(subject_id,teacher_id) DO UPDATE SET title=excluded.title,statement=excluded.statement,tasks=excluded.tasks,
		reference_name=excluded.reference_name,reference_data=excluded.reference_data,problem=excluded.problem,version=excluded.version`,
		subjectID, teacherID, d.Title, d.Statement, d.Tasks, d.ReferenceName, d.ReferenceData, problem.message, d.Version)
	if err != nil {
		return err
	}
	if err := tx.Commit(); err != nil {
		return err
	}
	writeJSON(w, problem.code, map[string]any{"error": problem.message, "draft_saved": true, "draft_version": d.Version})
	return nil
}
