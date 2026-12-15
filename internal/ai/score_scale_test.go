package ai

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"strings"
	"testing"

	"scangrader/internal/grading"
)

func TestGradeExampleUsesTaskScale(t *testing.T) {
	for _, tasks := range [][]grading.Task{
		{{Number: 2, Max: 10}, {Number: 3, Max: 15}},
		{{Number: 7, Max: 0.5}},
	} {
		var system string
		client := ChatClient{BaseURL: "https://fixture.invalid", HTTP: &http.Client{Transport: roundTrip(func(r *http.Request) (*http.Response, error) {
			var request struct{ Messages []map[string]string }
			if err := json.NewDecoder(r.Body).Decode(&request); err != nil {
				t.Fatal(err)
			}
			system = request.Messages[0]["content"]
			reply := modelReply(`{"manual":true}`)
			return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(reply))}, nil
		})}}
		client.grade(context.Background(), "2+2=4", "Сумма", "2+2", "4", tasks)
		start := strings.Index(system, `{"grades":`)
		if start < 0 {
			t.Fatal("в запросе нет примера оценивания")
		}
		var example struct{ Grades []grading.Grade }
		if err := json.NewDecoder(strings.NewReader(system[start:])).Decode(&example); err != nil || len(example.Grades) == 0 {
			t.Fatalf("не удалось прочитать пример оценивания: %v", err)
		}
		first := example.Grades[0]
		if first.Number != tasks[0].Number || first.Score == nil || *first.Score != tasks[0].Max {
			t.Errorf("пример полного решения не соответствует заданию %v: %s", tasks, strings.SplitN(system[start:], "\n", 2)[0])
		}
	}
}
