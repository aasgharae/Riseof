import { sheetForDrawerItem } from "./menu-registry.js";
const DRAWER_IDS = new Set(["profile", "quests", "board", "empire", "clan", "msgs", "reports", "shop", "settings", "admin", "help"]);
function isDrawerId(value) { return !!value && DRAWER_IDS.has(value); }
/** Uses the existing classic DOM and sheet renderer; no markup or styles are changed. */
export function attachClassicNavigation(elements) {
    const { menuToggle, drawerClose, drawerScrim, drawerPanel } = elements;
    if (!menuToggle || !drawerClose || !drawerScrim || !drawerPanel)
        throw new Error("Classic navigation DOM is incomplete.");
    menuToggle.onclick = elements.openDrawer;
    drawerClose.onclick = elements.closeDrawer;
    drawerScrim.onclick = elements.closeDrawer;
    drawerPanel.querySelectorAll("[data-menu]").forEach(button => {
        button.onclick = () => {
            const id = button.dataset.menu;
            if (!isDrawerId(id))
                return;
            elements.closeDrawer();
            if (id === "profile") {
                elements.openOwnProfile();
                return;
            }
            if (id === "admin") {
                elements.openAdmin?.();
                return;
            }
            if (id === "quests")
                elements.setQuestTab();
            const sheet = sheetForDrawerItem(id);
            if (sheet)
                elements.openSheet(sheet);
        };
    });
}
