/* Notes domain — CRUD with tags, pinning, and source references. Deletion is
   explicit-only (never part of an automated workflow). */

import { personalStore } from "./store";
import type { Note } from "./types";

let seq = 0;

export function newNoteId(): string {
  seq += 1;
  return `note-${Date.now().toString(36)}-${seq}`;
}

export async function createNote(
  input: { title: string; content: string; tags?: string[]; sourceRef?: string }
): Promise<Note> {
  const note: Note = {
    id: newNoteId(),
    title: input.title.trim() || "Untitled",
    content: input.content,
    tags: input.tags ?? [],
    pinned: false,
    createdAt: Date.now(),
    updatedAt: Date.now(),
    sourceRef: input.sourceRef,
    encrypted: false, // corrected at write time by the store
  };
  return personalStore.saveNote(note);
}

export async function updateNote(id: string, patch: Partial<Omit<Note, "id" | "createdAt">>): Promise<Note | null> {
  const note = await personalStore.getNote(id);
  if (!note) return null;
  const updated: Note = { ...note, ...patch, id: note.id, updatedAt: Date.now() };
  return personalStore.saveNote(updated);
}

export async function deleteNote(id: string): Promise<void> {
  await personalStore.deleteNote(id);
}

export async function listNotes(): Promise<Note[]> {
  const all = await personalStore.listNotes();
  return [...all].sort((a, b) => b.updatedAt - a.updatedAt);
}

/** Tag / title / content keyword search over local notes. */
export function searchNotes(notes: Note[], term: string): Note[] {
  const q = term.toLowerCase().trim();
  if (!q) return [];
  return notes.filter(
    (n) =>
      n.title.toLowerCase().includes(q) ||
      n.content.toLowerCase().includes(q) ||
      n.tags.some((t) => t.toLowerCase().includes(q))
  );
}

export async function notesByTag(tag: string): Promise<Note[]> {
  const all = await listNotes();
  return all.filter((n) => n.tags.includes(tag));
}