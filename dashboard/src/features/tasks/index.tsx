// Tasks, revisions and evidence (AR4.08). The shell shows `sections.Tasks`.
// A design can also place these parts itself. Each reads the workspace
// (view, filters, selection, drafts), takes no data props and uses only the
// theme tokens, so they agree with each other wherever they stand.
//
//   Tasks             The whole section: head, filters, list and side panel.
//   TaskFilterBar     Search, agent, repository, machine, milestone and
//                     priority, with the match count and the omitted rows.
//   TaskLayoutSwitch  Board or table. Stored with the filters.
//   TaskBoard         The filtered tasks in columns by what they wait for.
//   TaskTable         The same tasks as rows.
//   TaskDetail        The task in `selection.task`: instruction, revisions,
//                     prerequisites, evidence and the actions that fit it.
//                     Renders nothing while no task is selected.
//   TaskActions       The action buttons of one task, with their dialog.
//   NewTaskForm       Creates a task. Its text is kept as a draft. Give it
//                     onClose to learn when it should be put away.
//   useTaskList       The filtered, ordered tasks, for a design's own layout.
//
// A card or row selects its task and moves focus to the TaskDetail on the
// page, when there is one. Every action opens an ActionDialog with its
// impact, and is also in the menu of each card and row. Nothing is dragged.
import type { FeatureModule } from "../../shared/registry";
import { Tasks } from "./section";
import "./tasks.css";

export { TaskActions } from "./actions";
export { TaskBoard } from "./board";
export { TaskDetail } from "./detail";
export { TaskFilterBar, TaskLayoutSwitch, useTaskList } from "./filters";
export { NewTaskForm } from "./new-task";
export { TaskTable } from "./table";
export { Tasks };

export const sections: FeatureModule["sections"] = { Tasks };
