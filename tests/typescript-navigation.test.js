import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { CLASSIC_DRAWER_ITEMS } from "../frontend-ts/runtime/menu-registry.js";
import { attachClassicNavigation } from "../frontend-ts/runtime/classic-navigation.js";

test("typed navigation registry exactly matches the classic drawer markup", () => {
  const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
  const markupIds = [...html.matchAll(/data-menu="([^"]+)"/g)].map(match => match[1]);
  assert.deepEqual(markupIds, CLASSIC_DRAWER_ITEMS.map(item => item.id));
});

test("typed navigation preserves every classic drawer action and special cases", () => {
  const calls = [];
  const buttons = CLASSIC_DRAWER_ITEMS.map(item => ({ dataset: { menu: item.id }, onclick: null }));
  const elements = {
    menuToggle: { onclick: null },
    drawerClose: { onclick: null },
    drawerScrim: { onclick: null },
    drawerPanel: { querySelectorAll: () => buttons },
    openDrawer: () => calls.push("open"),
    closeDrawer: () => calls.push("close"),
    openSheet: sheet => calls.push("sheet:" + sheet),
    openOwnProfile: () => calls.push("own-profile"),
    openAdmin: () => calls.push("admin"),
    setQuestTab: () => calls.push("quest-tab:ach")
  };
  attachClassicNavigation(elements);
  elements.menuToggle.onclick();
  elements.drawerScrim.onclick();
  for (const button of buttons) button.onclick();

  assert.equal(calls[0], "open");
  assert.equal(calls[1], "close");
  assert.equal(calls.filter(call => call === "own-profile").length, 1);
  assert.equal(calls.filter(call => call === "quest-tab:ach").length, 1);
  for (const item of CLASSIC_DRAWER_ITEMS.filter(item => item.id !== "profile" && item.id !== "admin")) {
    assert.equal(calls.filter(call => call === "sheet:" + item.sheet).length, 1, item.id);
  }
  assert.equal(calls.filter(call => call === "admin").length, 1);
  assert.equal(calls.filter(call => call === "close").length, CLASSIC_DRAWER_ITEMS.length + 1);
});

test("typed navigation fails clearly when the classic drawer DOM is incomplete", () => {
  assert.throws(() => attachClassicNavigation({
    menuToggle: null, drawerClose: null, drawerScrim: null, drawerPanel: null,
    openDrawer() {}, closeDrawer() {}, openSheet() {}, openOwnProfile() {}, setQuestTab() {}
  }), /Classic navigation DOM is incomplete/);
});
