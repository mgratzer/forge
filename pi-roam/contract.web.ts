// The forge plugin's web contract: its side entry's token, so another page part can open the lens beside a
// conversation.

import { plugin } from "@earendil-works/pi-roam/v1/web";

/** The plugin's names on the page. */
const forgeWeb = plugin("mgratzer.forge");

/** The forge lens, a side entry of `SessionParts`: the forge run of the conversation the view is bound to. */
export const LensPane = forgeWeb.sidePart<undefined>("lens");
