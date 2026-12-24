import { useId, useMemo } from "react";
import { Button } from "../../components/ui";
import { useWorkspace } from "../../shared/workspace";
import { activeFilters, filterOptions, filterTasks } from "./model";
import { searchId } from "./parts";

// The filtered and ordered tasks that the board and the table both show.
export function useTaskList() {
  const { view, filters } = useWorkspace();
  return useMemo(() => filterTasks(view, filters), [view, filters]);
}

const selects = [
  ["agent", "Agent", "Any agent"], ["repository", "Repository", "Any repository"],
  ["machine", "Machine", "Any machine"], ["milestone", "Milestone", "Any milestone"]
] as const;

// One set of filters for every task view. It lives in the workspace, so it
// survives a change of layout, design or section.
export function TaskFilterBar() {
  const { view, filters, setFilters, clearFilters, go } = useWorkspace();
  const choices = filterOptions(view, filters);
  const shown = useTaskList().length;
  const active = activeFilters(filters).length;
  return <div className="task-filters" role="search" aria-label="Filter tasks">
    <label className="task-filter task-filter-search"><span>Search</span>
      <input id={searchId} type="search" className="control" value={filters.search} placeholder="Title, instruction or name"
        onChange={event => setFilters({ search: event.target.value })} /></label>
    {selects.map(([name, label, any]) => <label key={name} className="task-filter"><span>{label}</span>
      <select className="control" value={filters[name]} title={name === "agent" ? "Owns or directs the task"
        : name === "machine" ? "Where the owner runs" : undefined}
        onChange={event => setFilters({ [name]: event.target.value })}>
        <option value="">{any}</option>
        {choices[name].map(item => <option key={item.value} value={item.value}>{item.label}</option>)}
      </select></label>)}
    <label className="task-filter"><span>Priority</span>
      <select className="control" value={filters.priority}
        onChange={event => setFilters({ priority: event.target.value })}>
        <option value="">Any priority</option>
        {["1", "2", "3"].map(value => <option key={value} value={value}>Priority {value}</option>)}
      </select></label>
    <div className="task-filters-foot">
      <p className="task-count" role="status">
        {shown === view.tasks.length ? `${shown} ${shown === 1 ? "task" : "tasks"}`
          : `${shown} of ${view.tasks.length} tasks match`}
        {view.omitted.tasks > 0 && <>{" · "}{view.omitted.tasks} older {view.omitted.tasks === 1 ? "task is" : "tasks are"}
          {" "}left out of this view.</>}
      </p>
      {/* Outside the status, so a new count does not announce the link again. */}
      {view.omitted.tasks > 0 && <button type="button" className="task-link task-count" onClick={() => go("History")}>
        Read them in History</button>}
      {/* Always present, so clearing by keyboard never drops the focus. */}
      <Button tone="quiet" onClick={clearFilters} gate={active ? undefined
        : { available: false, reason: "No filter is set." }}>Clear filters</Button>
    </div>
  </div>;
}

const layouts = [["board", "Board"], ["table", "Table"]] as const;
export function TaskLayoutSwitch() {
  const { filters, setFilters } = useWorkspace();
  const name = useId();
  return <fieldset className="task-layouts">
    <legend className="sr-only">Layout</legend>
    {layouts.map(([value, label]) => <label key={value}>
      <input type="radio" name={name} className="sr-only" value={value}
        checked={filters.layout === value} onChange={() => setFilters({ layout: value })} />{label}</label>)}
  </fieldset>;
}
