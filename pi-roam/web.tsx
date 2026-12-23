// The forge lens on the page: a side entry of every session view (`SessionParts`), offered in its area's "+" menu, and
// the plugin's texts.

import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { BuildIcon } from "@earendil-works/pi-roam/v1/web";
import { SessionParts, sidePart } from "@earendil-works/pi-roam/v1/web/transcript";
import { LensPane } from "./contract.web.ts";
import { LensChip, LensOpener } from "./lens-chip.tsx";
import { LensPaneView } from "./lens-pane.tsx";
import { messages } from "./messages.ts";
import { forgePlugin } from "./plugin.ts";

/** The header item's part name. */
const forgeWebPart = forgePlugin.id("chip");

export default defineFacet((_host, self) => {
	self.contribute(SessionParts, [
		// Where the run is, in the header; it opens the pane when a run starts.
		{ slot: "header", part: forgeWebPart, component: LensChip },
		sidePart({
			token: LensPane,
			title: messages.message("title"),
			icon: BuildIcon,
			component: LensPaneView,
			// Mounted wherever the session shows with its area: it opens the pane when a run starts.
			commands: LensOpener,
			// Drawing it again reads the transcript anew: kept mounted while another view of its group shows.
			keepMounted: true,
		}),
	]);
	self.contribute(Translations, messages.translations);
});
