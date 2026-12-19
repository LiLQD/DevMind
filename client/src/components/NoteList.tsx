import type { FavoriteControls } from "../features/favorites/FavoriteButton";
import type { Note } from "../types";
import type { KeyboardEvent, ReactNode, Ref } from "react";

export type NoteListProps = {
  notes: Note[];
  noteListRef: Ref<HTMLDivElement>;
  exactSearchQuery: string;
  selectedNoteId?: string;
  isLoading: boolean;
  onViewNote: (id: string) => void;
  emptyMessage: string;
  emptyHint: string;
  favorites: FavoriteControls;
  leading?: ReactNode;
  emptyContent?: ReactNode;
  loadMore?: { loading: boolean; onLoad: () => void };
};

import NoteItem from "./NoteItem";

export default function NoteList({
  notes,
  noteListRef,
  exactSearchQuery,
  selectedNoteId,
  isLoading,
  onViewNote,
  emptyMessage,
  emptyHint,
  favorites,
  leading,
  emptyContent,
  loadMore,
}: NoteListProps) {
  const navigate = (event: KeyboardEvent<HTMLDivElement>) => {
    if (
      !["ArrowDown", "ArrowUp"].includes(event.key) ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey ||
      !(event.target instanceof Element) ||
      (event.target !== event.currentTarget &&
        !event.target.matches(".note-open"))
    )
      return;
    const items = [
      ...event.currentTarget.querySelectorAll<HTMLButtonElement>(
        ":scope > .note-item > .note-open",
      ),
    ];
    if (!items.length) return;
    event.preventDefault();
    const index = items.indexOf(event.target as HTMLButtonElement);
    const next =
      index < 0
        ? event.key === "ArrowDown"
          ? 0
          : items.length - 1
        : Math.max(
            0,
            Math.min(
              items.length - 1,
              index + (event.key === "ArrowDown" ? 1 : -1),
            ),
          );
    items[next]?.focus();
  };
  if (isLoading) {
    return (
      <div
        className="notes-list"
        ref={noteListRef}
        aria-busy="true"
        role="region"
        aria-label="Note list"
      >
        {Array.from({ length: 7 }).map((_, i) => (
          <div className="note-skeleton" key={i}>
            <div className="skeleton-block skeleton-title-sm" />
            <div className="skeleton-block skeleton-meta-sm" />
          </div>
        ))}
      </div>
    );
  }

  if (notes.length === 0 && !loadMore) {
    return (
      <div
        className="notes-list"
        ref={noteListRef}
        role="region"
        aria-label="Note list"
        tabIndex={0}
      >
        {leading}
        {emptyContent ?? (
          <div className="empty-notes">
            <p>{emptyMessage}</p>
            <span>{emptyHint}</span>
          </div>
        )}
      </div>
    );
  }

  return (
    <div
      className="notes-list"
      ref={noteListRef}
      role="region"
      aria-label="Note list"
      tabIndex={0}
      onKeyDown={navigate}
    >
      {leading}
      {notes.map((note) => (
        <NoteItem
          key={note._id}
          note={note}
          exactSearchQuery={exactSearchQuery}
          isActive={note._id === selectedNoteId}
          onView={() => onViewNote(note._id)}
          favorites={favorites}
        />
      ))}
      {loadMore && (
        <button
          type="button"
          className="secondary-btn"
          disabled={loadMore.loading}
          onClick={loadMore.onLoad}
        >
          {loadMore.loading ? "Loading notes…" : "Load more notes"}
        </button>
      )}
    </div>
  );
}
