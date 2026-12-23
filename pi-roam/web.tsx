// The lens as a side entry of every session view, in its area's "+" menu
import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { BuildIcon } from "@earendil-works/pi-roam/v1/web";
import { SessionParts, sidePart } from "@earendil-works/pi-roam/v1/web/transcript";
import { LensPane } from "./contract.web.ts";
import { LensOpener } from "./lens-opener.tsx";
import { LensPaneView } from "./lens-pane.tsx";
import { messages } from "./messages.ts";

export default defineFacet((_host, self) => {
	self.contribute(SessionParts, [
		sidePart({
			token: LensPane,
			title: messages.message("title"),
			icon: BuildIcon,
			component: LensPaneView,
			commands: LensOpener,
			// drawn again, it would read the transcript anew
			keepMounted: true,
		}),
	]);
	self.contribute(Translations, messages.translations);
});
