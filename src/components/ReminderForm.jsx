import { useState } from "react";

// A reminder is a task with a due date that can repeat. When a repeating reminder is marked
// done, the database adds the next one (migration 0020).

export const REPEAT_LABELS = {
  week: "Every week",
  month: "Every month",
  quarter: "Every 3 months",
  year: "Every year",
};

export default function ReminderForm({ initial, onSave, onCancel, onDelete, saving }) {
  const [title, setTitle] = useState(initial?.title ?? "");
  const [dueDate, setDueDate] = useState(initial?.due_date ?? "");
  const [repeatEvery, setRepeatEvery] = useState(initial?.repeat_every ?? "");
  const [notes, setNotes] = useState(initial?.notes ?? "");

  function handleSubmit(e) {
    e.preventDefault();
    onSave({
      title: title.trim(),
      due_date: dueDate || null,
      repeat_every: repeatEvery || null,
      notes: notes.trim() || null,
    });
  }

  return (
    <form onSubmit={handleSubmit} className="task-form reminder-form">
      <label htmlFor="rem-title">Reminder</label>
      <input
        id="rem-title"
        required
        placeholder="e.g. Pay estimated tax"
        value={title}
        onChange={(e) => setTitle(e.target.value)}
      />

      <label htmlFor="rem-due">Due date</label>
      <input id="rem-due" type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />

      <label htmlFor="rem-repeat">Repeats</label>
      <select id="rem-repeat" value={repeatEvery} onChange={(e) => setRepeatEvery(e.target.value)}>
        <option value="">Doesn't repeat</option>
        {Object.entries(REPEAT_LABELS).map(([value, label]) => (
          <option key={value} value={value}>
            {label}
          </option>
        ))}
      </select>
      {repeatEvery && (
        <p className="task-meta" style={{ margin: "4px 0 0" }}>
          When you mark it done, the next one is added{dueDate ? ", due one step after this due date" : ""}.
        </p>
      )}

      <label htmlFor="rem-notes">Notes</label>
      <textarea id="rem-notes" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />

      <div className="reminder-form-actions">
        <button type="submit" disabled={saving}>
          {saving ? "Saving…" : "Save reminder"}
        </button>
        <button type="button" onClick={onCancel}>
          Cancel
        </button>
        {onDelete && (
          <button type="button" className="danger-btn" onClick={onDelete}>
            Delete
          </button>
        )}
      </div>
    </form>
  );
}
