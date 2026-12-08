-- Черновики, сформированные до миграции, сохраняют исходное содержимое.
ALTER TABLE submissions ADD COLUMN review_context TEXT CHECK(review_context IS NULL OR json_valid(review_context));
