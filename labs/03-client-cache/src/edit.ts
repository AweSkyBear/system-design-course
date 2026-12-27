import type { Note, NoteFields } from './model.ts'

/**
 * Which fields does a save send? The form holds the whole note, so this version sends the whole note.
 * Exercise 1 is about what that does to a colleague who changed another field meanwhile.
 */
export function changedFields(_opened: Note, form: NoteFields): Partial<NoteFields> {
  return { text: form.text, color: form.color }
}
