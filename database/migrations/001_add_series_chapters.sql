-- 001_add_series_chapters: 系列章与节结构（series_chapters 表 + articles 章节外键与触发器）

CREATE TABLE series_chapters (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    series_id uuid NOT NULL REFERENCES series(id) ON DELETE CASCADE,
    title varchar(120) NOT NULL CHECK (char_length(btrim(title)) > 0),
    position integer NOT NULL CHECK (position >= 0),
    UNIQUE (series_id, position) DEFERRABLE INITIALLY DEFERRED,
    UNIQUE (series_id, id)
);

ALTER TABLE articles
    ADD COLUMN chapter_id uuid,
    ADD COLUMN section_number integer,
    ADD CONSTRAINT articles_section_membership CHECK (
        (chapter_id IS NULL AND section_number IS NULL) OR
        (series_id IS NOT NULL AND chapter_id IS NOT NULL AND section_number IS NOT NULL AND section_number >= 1)
    ),
    ADD CONSTRAINT articles_chapter_fk FOREIGN KEY (series_id, chapter_id)
        REFERENCES series_chapters(series_id, id) DEFERRABLE INITIALLY DEFERRED,
    ADD CONSTRAINT articles_section_number_unique UNIQUE (chapter_id, section_number)
        DEFERRABLE INITIALLY DEFERRED;

CREATE FUNCTION yukilog_clear_chapter_on_series_change()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    IF NEW.series_id IS DISTINCT FROM OLD.series_id THEN
        NEW.chapter_id := NULL;
        NEW.section_number := NULL;
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER articles_clear_chapter
BEFORE UPDATE OF series_id ON articles
FOR EACH ROW EXECUTE FUNCTION yukilog_clear_chapter_on_series_change();
