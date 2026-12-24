import { useId, useMemo, useRef, useState } from "react";
import { Button } from "../../components/ui";
import { count, spread } from "../../features/agents/model";
import { useWorkspace } from "../../shared/workspace";
import { chartId, useFocus } from "./focus";
import { DelegationList } from "./list";
import { DelegationMap } from "./map";
import { chart } from "./model";
import { SidePanel } from "./panel";

const forms = ["Map", "List"] as const;
export type Form = typeof forms[number];
// Only how this design draws the overview, so it stays in this tab. It
// outlives a section, a scenario and a visit to another design.
const formKey = "agentrelay.c.form";
export function useForm() {
  const [form, setForm] = useState<Form>(() => {
    try {
      return sessionStorage.getItem(formKey) === "List" ? "List" : "Map";
    } catch { return "Map"; }
  });
  return [form, (next: Form) => {
    setForm(next);
    try {
      sessionStorage.setItem(formKey, next);
    } catch { /* The browser refuses storage. The choice then ends with this design. */ }
  }] as const;
}

export function Overview() {
  const { view, go, connection } = useWorkspace();
  const [form, setForm] = useForm();
  const focus = useFocus();
  const data = useMemo(() => chart(view), [view]);
  const name = useId();
  const asList = useRef<HTMLInputElement>(null);
  // The map cannot be drawn where elements report no size. The list always can.
  const measurable = typeof ResizeObserver !== "undefined";
  const drawn = measurable ? form : "List";
  return <div className="c-overview">
    <SidePanel data={data} focus={focus} />
    <section className="c-chart" id={chartId} aria-label="Delegation" data-form={drawn}>
      <header className="c-chart-head">
        <h1>Delegation</h1>
        <fieldset className="c-forms"><legend className="sr-only">Show delegation as</legend>
          {forms.map(item => <label key={item}><input type="radio" name={name} className="sr-only"
            ref={item === "List" ? asList : undefined} checked={drawn === item} onChange={() => setForm(item)} />{item}</label>)}
        </fieldset>
        <p className="text-muted">{spread(view)}{connection.state !== "online" && ". Not live now"}
          {view.frozen && ". New work is frozen"}</p>
      </header>
      {data.loose.length > 0 && <p className="callout c-loose">{count(data.loose.length, "open task")} with no agent in this
        view. <Button tone="quiet" onClick={() => go("Tasks", { task: data.loose[0]!.id })}>Show in Tasks</Button></p>}
      {!measurable && form === "Map" && <p className="callout">This browser cannot draw the map. The list shows the same.</p>}
      {drawn === "Map" ? <DelegationMap data={data} focus={focus} onList={() => {
        // The button leaves with the map, so the keyboard moves to the choice.
        asList.current?.focus();
        setForm("List");
      }} /> : <DelegationList data={data} focus={focus} />}
    </section>
  </div>;
}
