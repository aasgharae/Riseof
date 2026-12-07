import type { ClassicDrawerId } from "./contracts.js";
import { sheetForDrawerItem } from "./menu-registry.js";
export interface ClassicNavigationElements {
 menuToggle:HTMLElement|null; drawerClose:HTMLElement|null; drawerScrim:HTMLElement|null; drawerPanel:HTMLElement|null;
 openDrawer:()=>void; closeDrawer:()=>void; openSheet:(sheet:ReturnType<typeof sheetForDrawerItem>)=>void;
 openOwnProfile:()=>void; setQuestTab:()=>void;
}
const DRAWER_IDS=new Set<ClassicDrawerId>(["profile","quests","board","empire","clan","msgs","reports","shop","settings","admin","help"]);
function isDrawerId(value:string|undefined):value is ClassicDrawerId{return !!value&&DRAWER_IDS.has(value as ClassicDrawerId);}
/** Uses the existing classic DOM and sheet renderer; no markup or styles are changed. */
export function attachClassicNavigation(elements:ClassicNavigationElements):void{
 const {menuToggle,drawerClose,drawerScrim,drawerPanel}=elements;
 if(!menuToggle||!drawerClose||!drawerScrim||!drawerPanel)throw new Error("Classic navigation DOM is incomplete.");
 menuToggle.onclick=elements.openDrawer; drawerClose.onclick=elements.closeDrawer; drawerScrim.onclick=elements.closeDrawer;
 drawerPanel.querySelectorAll<HTMLElement>("[data-menu]").forEach(button=>{
  button.onclick=()=>{
   const id=button.dataset.menu;if(!isDrawerId(id))return;
   elements.closeDrawer();
   if(id==="profile"){elements.openOwnProfile();return;}
   if(id==="quests")elements.setQuestTab();
   const sheet=sheetForDrawerItem(id);if(sheet)elements.openSheet(sheet);
  };
 });
}
