CREATE TABLE assignment_drafts (
    subject_id INTEGER NOT NULL,
    teacher_id INTEGER NOT NULL,
    title TEXT NOT NULL,
    statement TEXT NOT NULL,
    tasks TEXT NOT NULL,
    reference_name TEXT NOT NULL,
    reference_data BLOB CHECK(length(reference_data) <= 262144),
    problem TEXT NOT NULL,
    version TEXT NOT NULL,
    PRIMARY KEY (subject_id, teacher_id),
    FOREIGN KEY (subject_id, teacher_id) REFERENCES subject_teachers(subject_id, teacher_id) ON DELETE CASCADE
);
