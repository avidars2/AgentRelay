import { createRoot } from "react-dom/client";
import { useState } from "react";
import { scenarios, type Scenario } from "./contracts";
import { fixture } from "./fixtures";
import "./style.css";

function PreviewSeed() {
  const [scenario, select] = useState<Scenario>("Normal day");
  const state = fixture(scenario);
  return <main>
    <p>AgentRelay / Isolated preview fixture</p>
    <h1>Example Game Studio</h1>
    <label>Scenario <select value={scenario}
      onChange={event => select(event.target.value as Scenario)}>
      {scenarios.map(name => <option key={name}>{name}</option>)}
    </select></label>
    <ul>{state.tasks.map(task =>
      <li key={task.id}>{task.title} · {task.phase}</li>
    )}</ul>
  </main>;
}

createRoot(document.getElementById("root")!).render(<PreviewSeed />);
