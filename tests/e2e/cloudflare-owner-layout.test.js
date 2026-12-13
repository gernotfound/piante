import test from "node:test";
import assert from "node:assert/strict";
import { webkit } from "playwright";
import { browser, url, json, registerTestEnvironment } from "./support.js";

registerTestEnvironment();

async function assertControlsFit(page, context) {
  const issues = await page.evaluate(() => {
    const visible = node => node.getClientRects().length > 0;
    const problems = [];
    const elements = document.querySelectorAll(".admin-form input, .admin-form select, .admin-form textarea, .inventory-tools input, .inventory-tools select");
    for (const control of elements) {
      if (!visible(control) || ["checkbox","radio","hidden"].includes(control.type)) continue;
      const parent = control.parentElement, parentRect = parent.getBoundingClientRect();
      const bounds = control.getBoundingClientRect(), style = getComputedStyle(parent);
      const left = parentRect.left + parseFloat(style.borderLeftWidth) + parseFloat(style.paddingLeft);
      const right = parentRect.right - parseFloat(style.borderRightWidth) - parseFloat(style.paddingRight);
      if (Math.abs(bounds.left-left)>1.5 || Math.abs(bounds.right-right)>1.5 || bounds.height<44) {
        problems.push({id:control.id, type:control.type, left:bounds.left-left, right:bounds.right-right, height:bounds.height});
      }
    }
    for (const group of document.querySelectorAll(".specimen-ranges, .harvest-months")) {
      if (!visible(group)) continue;
      const rect=group.getBoundingClientRect(), parent=group.parentElement;
      const outer=parent.getBoundingClientRect(), style=getComputedStyle(parent);
      const left=outer.left+parseFloat(style.borderLeftWidth)+parseFloat(style.paddingLeft);
      const right=outer.right-parseFloat(style.borderRightWidth)-parseFloat(style.paddingRight);
      const legend=group.querySelector("legend").getBoundingClientRect();
      if(rect.left<left-1.5||rect.right>right+1.5||legend.left<rect.left-1.5||legend.right>rect.right+1.5) {
        problems.push({group:group.className, left:rect.left-left, right:rect.right-right, legendOverflow:legend.right-rect.right});
      }
    }
    for (const pair of document.querySelectorAll(".specimen-range-pair")) {
      if (!visible(pair)) continue;
      const [a,b] = [...pair.querySelectorAll("input")].map(node=>node.getBoundingClientRect());
      if (Math.abs(a.top-b.top)>1 || Math.abs(a.width-b.width)>1) problems.push({pair:pair.textContent});
    }
    if (document.documentElement.scrollWidth>innerWidth+1) problems.push({pageOverflow:document.documentElement.scrollWidth-innerWidth});
    return problems;
  });
  assert.deepEqual(issues,[],context);
}

async function checkFormLayout(engine, label, mobile) {
  const page=await engine.newPage({viewport:{width:320,height:740},hasTouch:mobile,isMobile:mobile});
  const plant={id:"p1",code:"ABC234",display_label:"Avocado",taxon_id:null,taxon_name:null,version:1,published_at:null};
  try {
    await page.route("**/api/v1/admin/session",r=>r.fulfill(json({authenticated:true})));
    await page.route("**/api/v1/admin/specimens?*",r=>r.fulfill(json({items:[plant],nextCursor:null})));
    await page.route("**/api/v1/admin/specimens/p1",r=>r.fulfill(json(plant)));
    await page.route("**/api/v1/admin/taxa?*",r=>r.fulfill(json({items:[],nextCursor:null})));
    await page.route("**/api/v1/admin/locations?*",r=>r.fulfill(json({items:[],nextCursor:null})));
    await page.route("**/api/v1/admin/specimens/p1/journal?*",r=>r.fulfill(json({items:[],nextCursor:null})));
    await page.route("**/api/v1/admin/specimens/p1/photos",r=>r.fulfill(json({cover:null,archive:[],nextCursor:null,budget:{photo_count:0,bytes_used:0,revision:0}})));
    await page.goto(url+"/admin.html");
    await page.getByRole("button",{name:"Avocado",exact:true}).waitFor();
    await page.getByRole("button",{name:"Aggiungi",exact:true}).click();
    const date=page.locator("#new-specimen-photo-date");
    for (const width of [320,360,390,430,768,1024,1440]) {
      await page.setViewportSize({width,height:740});
      await assertControlsFit(page,label+" creazione "+width);
      const navigation=await page.locator(".admin-navigation").evaluate(node=>{
        const buttons=[...node.querySelectorAll("button")], rects=buttons.map(b=>b.getBoundingClientRect());
        const labels=buttons.map(b=>{const text=b.querySelector("span"), range=document.createRange();range.selectNodeContents(text);
          const box=range.getBoundingClientRect(),outer=b.getBoundingClientRect();
          return {label:text.textContent,width:box.width,available:outer.width,lines:range.getClientRects().length,
            fits:box.left>=outer.left&&box.right<=outer.right&&range.getClientRects().length===1};});
        return {count:buttons.length,labelsFit:labels.every(l=>l.fits),labels,targets:rects.every(r=>r.width>=44&&r.height>=44),widthDelta:Math.max(...rects.map(r=>r.width))-Math.min(...rects.map(r=>r.width))};
      });
      assert.ok(navigation.count===4&&navigation.labelsFit&&navigation.targets&&navigation.widthDelta<=1,label+" navigazione "+width+": "+JSON.stringify(navigation));
      const tabs=await page.locator("#create-panel > .admin-tabs").evaluate(node=>{
        const boxes=[...node.querySelectorAll("button")].map(b=>b.getBoundingClientRect());
        const form=document.querySelector("#specimen-create").getBoundingClientRect();
        const own=node.getBoundingClientRect();
        return {widths:Math.max(...boxes.map(b=>b.width))-Math.min(...boxes.map(b=>b.width)),
          heights:Math.max(...boxes.map(b=>b.height))-Math.min(...boxes.map(b=>b.height)),
          left:Math.abs(own.left-form.left),right:Math.abs(own.right-form.right),
          rows:new Set(boxes.map(b=>Math.round(b.top))).size,
          opaque:getComputedStyle(document.querySelector(".admin-navigation")).backgroundColor==="rgb(255, 255, 255)"};
      });
      assert.ok(tabs.widths<=1&&tabs.heights<=1&&tabs.left<=1&&tabs.right<=1&&tabs.opaque,label+" griglia "+width+": "+JSON.stringify(tabs));
      assert.equal(tabs.rows,width>=760?1:2);
      await date.fill("2026-12-01");
      await assertControlsFit(page,label+" data compilata "+width);
      assert.equal(await date.inputValue(),"2026-12-01");
      await date.fill("");
    }
    await page.setViewportSize({width:320,height:740});
    for (const type of ["taxon","cultivar","lot","location","container","specimen"]) {
      await page.locator('[data-create="'+type+'-create"]').click();
      await assertControlsFit(page,label+" modulo "+type);
    }
    await page.getByRole("button",{name:"Inventario",exact:true}).click();
    await page.locator("#inventory-advanced > summary").click();
    for (const width of [320,390,768,1024]) {
      await page.setViewportSize({width,height:740});
      await page.locator("#filter-germinated-from").fill("2026-01-01");
      await assertControlsFit(page,label+" filtri "+width);
    }
    await page.locator("#inventory-advanced > summary").click();
    await page.getByRole("button",{name:"Avocado",exact:true}).click();
    await page.locator("#specimen-photo-date").waitFor();
    await page.getByText("Nessuna copertina registrata.",{exact:true}).waitFor();
    for (const width of [320,390,1024,1440]) {
      await page.setViewportSize({width,height:740});
      await assertControlsFit(page,label+" dettaglio "+width);
    }
  } finally { await page.close(); }
}

test("Chrome: geometria di creazione, filtri e dettaglio",async()=>{
  await checkFormLayout(browser,"Chrome",false);
});

test("WebKit: date native e geometria dei moduli mobile/desktop",async()=>{
  const safari=await webkit.launch({headless:true});
  try { await checkFormLayout(safari,"WebKit",true); }
  finally { await safari.close(); }
});
