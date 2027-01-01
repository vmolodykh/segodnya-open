import { useMemo, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { Search, X } from "lucide-react";
import { habitRepository } from "../../habits/data/habitRepository";
import { planningRepository } from "../../planning/data/planningRepository";
import type { Task } from "../../tasks/domain/task";
import { searchEntities, type SearchHit } from "../domain/globalSearch";

export function GlobalSearchDialog({ open, tasks, onClose, onSelect }: { open: boolean; tasks: Task[]; onClose: () => void; onSelect: (hit: SearchHit) => void }) {
  const [query, setQuery] = useState("");
  const indexed = useLiveQuery(async () => {
    if (!open) return { habits: [], projects: [], goals: [] };
    const [habits, projects, goals] = await Promise.all([habitRepository.all(), planningRepository.projects(), planningRepository.goals()]);
    return { habits, projects, goals };
  }, [open], { habits: [] as Awaited<ReturnType<typeof habitRepository.all>>, projects: [] as Awaited<ReturnType<typeof planningRepository.projects>>, goals: [] as Awaited<ReturnType<typeof planningRepository.goals>> });
  const close = () => { setQuery(""); onClose(); };
  const hits = useMemo(() => searchEntities(query, { tasks, ...indexed }), [query, tasks, indexed]);
  if (!open) return null;
  return <div className="modal-backdrop search-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) close(); }}>
    <section className="global-search" role="dialog" aria-modal="true" aria-labelledby="global-search-title">
      <h2 id="global-search-title">Поиск по Сегодня</h2>
      <div className="global-search-input"><Search size={18} /><input autoFocus aria-label="Поиск по всем разделам" placeholder="Дело, проект, цель или привычка" value={query} onChange={(event) => setQuery(event.target.value)} /><button className="icon-button" aria-label="Закрыть поиск" onClick={close}><X size={18} /></button></div>
      <div className="global-search-results" aria-live="polite">
        {!query.trim() ? <p className="quiet-empty">Начни вводить название или слово из заметки.</p> : hits.length ? hits.map((hit) => <button className="global-search-result" key={`${hit.kind}:${hit.id}`} onClick={() => { setQuery(""); onSelect(hit); }}><span><strong>{hit.title}</strong><small>{hit.detail}</small></span><span className="search-kind">{{ task: "Дело", habit: "Привычка", project: "Проект", goal: "Цель" }[hit.kind]}</span></button>) : <p className="quiet-empty">Ничего не найдено</p>}
      </div>
      <p className="search-shortcut">Esc — закрыть</p>
    </section>
  </div>;
}
