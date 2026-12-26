// The places of the computer that the service runs on. Tests hand over places of their own.
import { homedir } from "node:os";
import { fileURLToPath } from "node:url";
import { applicationData } from "../../paths.js";
import { closedPlaces, type Places, type System } from "./places.js";

// The folder that this program was built in. disk.ts finds it by its number, so another name for it does not help.
const checkout = fileURLToPath(new URL("../../../..", import.meta.url));

export const placesHere = (): Places =>
  closedPlaces({ system: process.platform as System, home: homedir(), env: process.env, own: [applicationData(), checkout], data: [applicationData()] });
