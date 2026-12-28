# PTZ Camera Controller — Kontext pro nový chat

## O co jde

Webová aplikace pro ovládání dvou PTZ kamer v konferenční/jednací sále. Běží jako **lokální HTML soubor** (`file://`) na Windows PC v sále. Komunikuje s Python WebSocket serverem (`ptz_server.py`), který posílá HTTP CGI příkazy na kamery přes LAN.

> ✅ **Stav: v ostrém provozu** — appka se **aktivně používá v sále**. Kromě `file://` běží i
> **server-centricky**: `ptz_server.py` ji servíruje přes HTTP (port 80) a drží data na serveru,
> takže je dostupná z jakéhokoli zařízení v síti přes IP sálového PC. Sken po souřadnicích (VISCA),
> dedup obličejů ve skenu, výchozí pozice sedadel i urychlení skenu jsou **ověřené naostro**.
> Zbývají už jen volitelná vylepšení a budoucí verze (V3.0 OBS integrace) — viz `ROADMAP.md`.
> *(Databáze osob + rozpoznávání tváří bylo 24. 12. zrušeno — viz níže.)*

> 📄 **Uživatelský průvodce pro obsluhu:** `docs/Ovladani_kamer_pruvodce.docx` — jednostránkový
> A4 návod (Kamera 1 Pódium / Kamera 2 Hlediště, presety, skenování, práce s fotkami sedadel,
> nástroje nad hledištěm). Finální verze z OneDrive, do repa vložená beze změny.
>
> 💡 **Nápověda přímo v appce:** tlačítko „Nápověda" v hlavičce (vedle „Nastavení",
> `#helpBtn` → `openHelp()`/`closeHelp()`) otevře modál `#helpOverlay` s obsahem a vzhledem shodným
> s tím docx — ikony jsou vytažené přímo z dokumentu (base64 v HTML). Když se upraví docx průvodce,
> měl by se podle něj srovnat i tenhle modál.

---

## Architektura

```
Prohlížeč (jakékoli zařízení v LAN)  →  http://<IP-sálového-PC>/   (port 80, default)
        │                                   (ptz_server.py servíruje HTML + datové API)
        │  HTTP  GET/PUT /api/data/<bucket>  →  úložiště na serveru (ptz_data/*.json)
        │  WS    ws://<host>:8765            →  PTZ příkazy
        │  WHEP  http://<host>:8890 (video)  →  CORS proxy → MediaMTX :8889
        ▼
ptz_server.py   (Python, systray app; HTTP appky :80 (APP_PORT), WS :8765, WHEP proxy :8890 — bind 0.0.0.0)
        │
        │ HTTP CGI
        ├──▶ Kamera 1 – Pódium    (IP např. 192.168.1.51)
        └──▶ Kamera 2 – Komentáře (IP např. 192.168.1.52)
                │
                │ RTSP → MediaMTX → WebRTC/WHEP → prohlížeč
                └──▶ Live náhled ve scan modalu
```

> **Dva režimy běhu:** přes `http://…/` (SERVER_MODE — data na serveru, sdílená
> mezi zařízeními) nebo přes `file://` (fallback — data per-browser v localStorage/IndexedDB).
> Host pro WS/video je dynamický podle `location.hostname` (file:// → `localhost`).

**Kamery:** VHD V600 (nebo podobné), **CGI protokol** (port 80):
- Pohyb: `GET /cgi-bin/ptzctrl.cgi?ptzcmd&up&5`
- Stop pan/tilt: `GET /cgi-bin/ptzctrl.cgi?ptzcmd&ptzstop` ⭐ (NE `stop` — konvence PTZOptics/VHD)
- Stop zoom/focus: `zoomstop` / `focusstop`
- Preset uložit: `GET /cgi-bin/ptzctrl.cgi?ptzcmd&posset&N`
- Preset vyvolat: `GET /cgi-bin/ptzctrl.cgi?ptzcmd&poscall&N`
- Preset smazat: `GET /cgi-bin/ptzctrl.cgi?ptzcmd&posdel&N`

**VISCA-over-IP** (raw, bez Sony hlavičky, UDP **1259**) — pro sken „po souřadnicích":
- Dotaz pan/tilt: `81 09 06 12 FF` → `90 50 <pan 4 nib> <tilt 4 nib> FF` (signed 16-bit)
- Dotaz zoom: `81 09 04 47 FF`
- Abs pan/tilt: `81 01 06 02 VV WW <pan 4 nib> <tilt 4 nib> FF`
- Abs zoom: `81 01 04 47 <zoom 4 nib> FF`
- Ověřeno naostro `coords_test.py` (round-trip, odchylka 0).

> ⚠️ **Hardware joystick AVMatrix PKC3500** (RS485/Pelco-D) **sdílí preset paměť kamery** s appkou — přepíše uložené presety. Proto sken „po souřadnicích" přes VISCA místo presetů.

---

## Soubory

| Soubor | Popis |
|-------|-------|
| `SL Meeting_Ovládání PTZ kamer.html` | Hlavní appka (~5300 řádků), standalone HTML |
| `ptz_server.py` | Python WebSocket server + MediaMTX manager |
| `mediamtx.exe` + `mediamtx.yml` | RTSP→WebRTC konvertor (vedle ptz_server.py) |
| `.claude/agents/ptz-checker.md` | Nezávislý revizor pro Claude Code (jen čte a hlásí) — spouštět v nové session |

**Instalace:** `pip install websockets pillow pystray`.

**Spuštění (jeden krok):** dvojklik na **`start_ptz.bat`** (nebo `start_ptz_bez_okna.vbs` pro běh bez černého okna). Server naběhne, zobrazí se v systray a **sám otevře appku v prohlížeči** (po ~1 s, ať stihne naběhnout WS). Prohlížeč nedokáže server spustit sám (sandbox), proto se startuje server a ten otevře stránku; tlačítko „Připojit server" v appce slouží na (re)connect.

---

## Funkce appky

### CAM 1 — Pódium (levý panel)
- Manuální ovládání (šipky, zoom, focus; hold = plynulý pohyb, klik = krátký pohyb 350ms) se od 19. 11. otevírá **ikonkou joysticku** (`#ctrlFloatBtn1`) jako **plovoucí okno** — viz sekce „Plovoucí okno manuálního ovládání" níže. Hlavička „PÓDIUM" byla odebrána.
- Presety: karty s fotkou, klik = vyvolat preset, hold 2s = uložit aktuální polohu (u sedadel CAM2 jen na právě vyvolaném sedadle)
- **Aktivní preset zůstává orámovaný** (obě kamery; `.active-preset`, `_setActive`/`_markActive`) — 3px rámeček v barvě horní linky panelu (CAM1 modrá, CAM2 oranžová). U CAM2 je zdrojem pravdy sedadlo (`_activeSlotIdx`). Zruší ho sken a tlačítko střed.
- **Lišta presetů**: vlevo tlačítko **Uložit preset** (zelené, `saveLastPresetManual(1)` — uloží ruční doladění do posledního vyvolaného presetu), vpravo **ikonka joysticku** (`#ctrlFloatBtn1`, modrá — otevře plovoucí ovládání; umístěna vpravo jako u CAM2, kvůli úspoře vertikálního místa). *(„Přidat preset" na CAM1 bylo 7. 11. úplně odstraněno.)*
- **5 pevných presetů** (`CAM1_FIXED`, `renderCam1FixedPresets`, **bez kontext menu, nemazatelné**) jako **ikonový pruh s malými mezerami (6px) a bez textových popisků** (jméno jen tooltip): Scénka sedící (2× pose-sedící) / Řečník nižší / Předsedající / Řečník vyšší / Scénka stojící (2× pose-stojící). Ikony 3 „osobních" presetů (`_cam1Icon`) = **jednotný panáček v saku s kravatou** (`_CAM1_SUIT`): předsedající + čárka (pultík) pod ním, vyšší + šipka nahoru vpravo, nižší + šipka dolů vlevo. Na úzkém okně se pruh zalomí **pod** tlačítko (`cam1-preset-layout` flex-wrap).
- Tlačítka stejného stylu jako v Komentářích (`cam2-tool-btn`, border = barva písma). Tlačítko „Přesunout" zrušeno.
- Skrytí presetů (hide mode), rozsah čísel presetů: 1–99

### CAM 2 — Komentáře (pravý panel)
- Stejné ovládání jako CAM 1 (manuální ovládání = plovoucí okno, ikonka joysticku `#ctrlFloatBtn2` **amber** jako tlačítko Kompaktní; v liště úplně vpravo, napravo od přepínače zobrazení). Hlavička „KOMENTÁŘE" odebrána.
- **Toolbar = jen ikony** (icon-only, čtverec 42×42, popisek jako tooltip): Skenovat / Přidat sedadlo / Přesunout / Uložit preset / Výchozí pozice / Smazat všechny fotky + pose 🧍🪑 … a vpravo **přepínač zobrazení** (`#seatLayoutBtn2`, Detailní/Kompaktní) + **joystick** (plovoucí ovládání). **Přepínač zobrazení je jen ikonka — pevná velikost 42×42 jako ostatní (plně vyplněná mřížka 3×3), stav v tooltipu.**
- **Detailní kartový přehled** (`presetsGrid2`, `renderPresets`) = jen **vyfocená** sedadla (karta bez `p.img` se nevykresluje — po smazání fotky zmizí). Karta: fotka + **číslo sedadla vpravo nahoře** (z názvu „Sedadlo XX"), **bez spodního popisku** „Sedadlo XX".
- **Seat layout** — zobrazení hlediště s rozmístěním sedadel (Blok A + Blok B)
- **Kalibrace sedadla bez módu** — klikni na sedadlo (kamera najede/nic), dolaď joystickem a dej **Uložit preset** → uloží polohu do presetu + VISCA souřadnice. (Dřívější mód „Editace presetů sedadel" byl zrušen; jeho funkce zůstávají v kódu „uspané".)
- **Pravý klik na sedadlo = kontextové menu** (`_showSeatCtxMenu`, na úrovni `.seat-slot` ve `_makeViewSlotOld`). Dvě situace:
  - **sedadlo S fotkou** → rovnou **dialog „Smazat fotku?"** (`openDeletePhotoDialog`/`deletePhotoResolve`, `#deletePhotoOverlay` — stejný jako hromadný „Smazat všechny fotky?", ale pro jedno sedadlo): vždy smaže fotku (`deleteSlotPhoto`, preset/pozice zůstává; **sedadlo se vrátí na defaultní prázdný vzhled** — přerušovaný rámeček + číslo, ne karta s placeholder postavičkou, protože karta se vykresluje jen při `preset.img`) + checkbox „Vrátit preset na výchozí pozici?" (`_resetSeatToDefault` — slotCoords[si] ← slotDefaultCoords[si], jen přepíše pozici, kamerou nehýbe);
  - **sedadlo BEZ fotky** → „Skenovat a přidat fotku" (`scanSingleSeat` → `startScan(si)` jen pro to sedadlo; vyžaduje kalibraci sedadla).
  - Ikonka koše na kartě zrušena.
- **„Smazat všechny fotky"** otevře dialog (`openClearResetDialog`): vždy hromadně smaže fotky/karty CAM2; **checkbox** navíc vrátí pracovní pozice na uložené výchozí (`slotCoords ← slotDefaultCoords`, `_applyResetSeatsToDefault`). Samostatné tlačítko „Vrátit výchozí" zrušeno.
- Rozsah čísel presetů: 175–255

### Plovoucí okno manuálního ovládání (od 19. 11. 2026)
- Manuální ovládání (PTZ pad, zoom, focus, pozice) není inline, ale **plovoucí okno**, které jde **chytit za hlavičku a přetáhnout kamkoli**; **bez podkladu — layout pod ním zůstává aktivní**. Otevírá ho **ikonka joysticku** v liště každé kamery: `#ctrlFloatBtn1` (CAM1, modrá, vpravo v liště presetů), `#ctrlFloatBtn2` (CAM2, stejný vzhled jako pose/Kompaktní — `#fef3c7`/`#92400e`, úplně vpravo v toolbaru).
- DOM zůstal na místě: `#cam1CtrlBody` / `#cam2CtrlBody` (`.cam2-controls-collapsible`). Otevřený stav = `position:fixed` karta (horní pruh v barvě kamery, hlavička `.ctrl-window-head` s titulkem + křížek; tažení za hlavičku), zavřený stav = `display:none` (třída `collapsed`). Žádný backdrop.
- JS: `toggleCam1Controls`/`toggleCam2Controls` (přepínač), `_openCtrlWindow(cam)` (zavře druhé okno, naváže Escape), `closeAllCtrlWindows()`, `_ctrlMakeDraggable(win)` (tažení za hlavičku, pozice drží i po zavření). Zavření: křížek / Escape / znovu klik na ikonku.
- Hlavičky panelů „PÓDIUM"/„KOMENTÁŘE" a stará rozbalovací lišta „Manuální ovládání kamery ▼" byly odebrány (úspora místa na half-screen). Prázdné `.panel-body` obou kamer má `padding-top:0`.
- Ikonka joysticku = plně vyplněný SVG (kulička + páka + trapézový podstavec s tlačítkem jako výřez, `fill-rule:evenodd`) dle dodané předlohy; obarvení `currentColor` (CAM1 modrá, CAM2 `#92400e` — stejně jako pose/Kompaktní tlačítka).

### Seat layout
Původní pevný layout z jednacího hlediště (obnovený na žádost):

**Blok A (levý):**
```
Řada 1: [16,15,14,13,12,11]        odsazení ~1.5×krok
Řada 2: [27,26,25,24,23,22,21]     odsazení ~0.5×krok
Řada 3: [38,37,36,35,34,33,32,31]  bez odsazení
Řada 4: [47,46,45,44,43,42,41]     odsazení ~0.5×krok
Řada 5: [57,56,55,54,53,52,51]     odsazení ~0.5×krok
Řada 6: [0,1]                      bez odsazení
```

**Blok B (pravý):**
```
Řada 1: [111..116]   odsazení ~1.5×krok (pyramida)
Řada 2: [121..127]   odsazení ~1×krok
Řada 3: [131..138]   odsazení ~0.5×krok
Řada 4: [141..148]   bez odsazení
Řada 5: [151..158]   bez odsazení
Řada 6: [161..167]   bez odsazení
```
*(7. 11.: doplněna 16, 116, 127, 138; odebrána 168. TOTAL_SEATS = 81.)*
**Pozor:** úložiště (`slotCoords`/`slotPresets`/`slotAssignments`/`slotDefaultCoords`) je indexované podle pořadí v `SEAT_NUMBERS`. Při změně layoutu se pole jen přepočítají na novou délku (bez migrace podle čísla) → **hodnoty se posunou, nutná překalibrace.**

Čísla sedadel = čísla presetů na CAM2 (přímé mapování).

**Responsivní viewport (`applyZoom`):** velikost sedadla (`--card-w`) se dopočítává podle šířky okna a od 700 px i podle výšky, aby se panel vešel bez scrollování (`_seatAvailH`/`_fitH`, sedadlo min. 45 px). Na širokém okně oba bloky **vedle sebe**. Na úzkém (např. 1080p split-screen) by byly moc malé → **STACKED režim** (třída `seat-stacked` na `<html>`): bloky **pod sebou** (`.seat-hall-live` sloupec) a sedadla **zvětšená** (`calcCardWStacked`, strop `STACK_MAX_C`). CAM1 velikost (`--cam1-card-w`) je na stacked nezávislá (`cam1Base`).

**Vycentrování sektorů:** řady v obou blocích jsou vycentrované (symetrická pyramida, `align-items:center`, odsazení `INDENT_L/R` = 0), celá skupina je vycentrovaná v panelu. **Výjimka: řada [0,1]** zůstává vlevo (`align-self:flex-start`).

**Dynamický layout (minimum):** `SEAT_LAYOUT` je měnitelný (`let`), ukládá se do `ptz_seat_layout` (default `_SEAT_LAYOUT_DEFAULT`); `_rebuildSeatMaps()` přepočítá `SEAT_NUMBERS`/`SEAT_NUM_TO_IDX`/`TOTAL_SEATS`. Tlačítko `+` v liště CAM2 otevře dialog **„Upravit sedadla"** (`openSeatEditor`) — přidat číslo do bloku/řady, smazat podle čísla. `_remapSeatStorageByNumber` po změně přemapuje slot* pole **podle čísla sedadla** → kalibrace/fotky drží. Layout je i v záloze (export/import v2).

### Scan modal (skenování hlediště)
- **Překrývá JEN box Komentáře (CAM2)** — `#scanOverlay` je přesunutý (JS `_mountScanInCam2` při startu) do `.panel--cam2` jako `position:absolute; inset:0` **backdrop** (poloprůhledný — layout sedadel pod ním zůstává **vidět, jen zašedlý/neaktivní**). Samotné okno je **vyskakovací karta přirozené velikosti** (ne na celou plochu), centrovaná (`align-items:flex-start`). Při otevření dostane panel třídu `cam2-scanning` (min-height 480px, aby se karta vešla). **Panel Pódium (CAM1) nahoře zůstává aktivní** (samostatný panel). Dřív to byl fullscreen overlay přes celou appku.
- **Layout okna:** vlevo RTSP náhled (`.scan-video-wrap`, pevně 16:9, `width:min(560px,58vw)`), vpravo **úzký sloupec stejně vysoký jako video** (`.scan-right-col`, `width:clamp(240px,26vw,280px)`, `align-self:stretch`) — nahoře progress + statistiky (Sedadla/Extra/Přeskočeno), pod tím dlouhý log (`flex:1`). Na úzkém okně (≤760px) se to zalomí pod sebe.
- **Parametry skenu jsou v Nastavení** (sekce „Skenování hlediště"): tilt nahoru před zoomem, min. jistota obličeje, rychlý sken, base práh obsazenosti, přijmout bez zoomu, **čekat na doostření** (`focusWaitInput`) + **max. čekání ms** (`focusMaxMsInput`). ID + onchange na `_scan.*` (v paměti, nepersistují se).
- **Čekání na doostření (varianta A — ostrost z obrazu):** po přejezdu na sedadlo i po zoom-in sken čeká, až se autofokus ustálí, než detekuje/fotí (řeší rozmazání hlavně při přejezdu mezi řadami). `_frameSharpness()` = gradientová energie (Tenengrad-lite) na centrálním výřezu downscalovaného frame; `_waitForFocus(maxMs)` čeká, až ostrost **přestane růst u vrcholu** (odolné vůči šumu: reset stable jen při novém vrcholu > `focusStableDelta`; + podmínka `focusPeakFrac`), se stropem `focusMaxMs`. Brzký návrat když je obraz ostrý hned → zrychlený sken zůstává rychlý. Config `_scan.focusWait/focusMaxMs/focusMinMs/focusPollMs/focusStableN/focusStableDelta/focusPeakFrac`. (Prahy doladit naostro.)
- Otevře se z panelu CAM2
- Zobrazí live WebRTC stream z CAM2 (přes MediaMTX WHEP endpoint `http://localhost:8889/cam2/whep`)
- Kamera projíždí kalibrovanými sedadly (**po VISCA souřadnicích** `slotCoords`, fallback preset) a fotí tváře
- Výběr tváře: nejblíž **top-center** (`_pickSeatFace`), brána obsazenosti
- Fotka sedadla: 4:3 ořez vycentrovaný na obličej, top-center, **bez detekčního rámečku** (`_faceCropPhoto`)
- **Zoom-in sken** (`_scan.zoomScan`) — defaultně zapnutý napevno (zaškrtávátko zrušeno) — přiblíží a od nejtěsnějšího oddaluje
- Detekce + embeddingy tváří přes face-api.js (ssdMobilenetv1 + faceLandmark68Net + faceRecognitionNet) — **jen pro dedup** stejných obličejů ve skenu
- Modely se stáhnou z CDN při prvním použití (~12MB), **jen když je dedup zapnutý**
- **Dedup obličejů napříč sedadly** (`_scan.dedupFaces`, default on) — embedding každé přijaté tváře se ukládá do `_scan.capturedDescriptors` a nová tvář se porovná (Euklid, práh `dedupDistance` default 0.5) proti dřív nafoceným v tomto skenu → shoda = duplikát, skip. Řeší „sken jede odpředu, stejná tvář zachycená i u sedadla za ní". Embedding počítá `_faceDescriptorForFace` (jednou).

### ~~Databáze osob~~ — ZRUŠENO (24. 12. 2026)
- **Databáze osob + rozpoznávání tváří z databáze bylo odstraněno** (nebude se používat). Z appky zmizelo: tlačítko „Databáze osob" (`personsDbBtn`), modál `#personsDbOverlay`, lightbox fotek, úložiště osob (IndexedDB `ptz_persons` + persons kbelík na serveru, `_persons`, `_savePersonsDB`/`_loadPersonsDB`), rozpoznávací cesta ve skenu (`_findBestMatch`, `_recognizeFace`, `recognizedIds`) i práh rozpoznávání (`faceMatchThreshold`).
- **Co zůstalo:** detekce tváří pro fotky sedadel a **dedup stejných obličejů** ve skenu (viz výše) — ty databázi osob nepotřebují.

### Nastavení (boční panel)
- **Připojit / Restartovat server** (úplně nahoře) — samostatné tlačítko (`connectBtn`, `toggleConnect`), přesunuto z hlavičky; v hlavičce zůstala jen stavová tečka.
- **Záloha / obnova (vše)** — export/import JSON pokrývá presety+fotky, `slotCoords`, `slotDefaultCoords`, `slotPresets`, `slotAssignments` a nastavení (`ptz_settings`). Verze 2, zpětně kompatibilní s v1. Pro přenos na jiný PC. *(Osoby se už neexportují — Databáze osob zrušena.)*
- Kamera 1 – IP, user, pass, rychlosti, test připojení
- Kamera 2 – IP, user, pass, rychlosti, test, RTSP URL, „✓ Použít RTSP URL" (spustí MediaMTX)
- Pozice sedí/stojí (čísla presetů pro speciální pozice)
- Log

---

## Technický stack

- **Frontend:** Vanilla JS, CSS custom properties, IndexedDB
- **Fonty:** DM Sans, DM Mono, Bebas Neue (Google Fonts)
- **Face detection:** @vladmandic/face-api@1.7.15, TensorFlow.js@4.17.0, BlazeFace@0.0.7
- **Backend:** Python 3, `websockets`, `pillow`, `pystray`, `asyncio`
- **Video:** MediaMTX (RTSP→WebRTC), WHEP protokol

---

## Úložiště dat

**Pozice sedadel (od 28. 12.):** plánek i přehled fotek najíždějí přes `_recallSeat(si)` (souřadnice, preset jen jako záloha) a ukládají přes `_saveSeat(si)`; v režimu výchozích pozic se uloží výchozí i pracovní.

**Víc zařízení:** `slots` se ukládají přes `_srvPutSlots()` — načte stav serveru a přepíše jen sedadla změněná tady (`_mergeSlots`, základ `_slotsBase`). Cizí změny načte `_refreshFromServer()` po návratu na stránku nebo do 15 s (`GET /api/version`). `presets` se ukládají celé, platí poslední zápis.

**Aktualizace na sálovém PC:** nahradit jen soubory appky (HTML, `ptz_server.py`), složku `ptz_data/` nechat; pak restart serveru a obnovení stránky na všech zařízeních.

**SERVER_MODE (http://…/, port 80):** zdroj pravdy je server — složka `ptz_data/`, 4 JSON kbelíky.
Appka si je při startu natáhne (`_hydrateFromServer`) do localStorage/IndexedDB a při každém
uložení pošle zpět (`_srvPut` → `PUT /api/data/<bucket>`). localStorage/IndexedDB tak slouží
jen jako lokální cache naplněná ze serveru.

| Kbelík na serveru (`ptz_data/<b>.json`) | Obsah | Lokální cache |
|------|-----|-----|
| `settings` | IP, hesla, rychlosti, pozice, RTSP | localStorage `ptz_settings` |
| `slots` | assignments + presets + coords + default_coords + seat_layout | localStorage `ptz_slot_*`, `ptz_seat_layout` |
| `presets` | `{cam1, cam2}` — presety vč. fotek | IndexedDB `ptz_controller/presets` |

**file:// fallback:** žádný server — data žijí jen v localStorage/IndexedDB daného prohlížeče
(původní chování). `_srvPut`/`_hydrateFromServer` jsou no-op.

> Migrace file:// → server: Export (stará verze) → Import (přes IP). Import pushne všechny kbelíky na server.

**⚠️ Pořadí při startu (`_boot`) je důležité:** v `SERVER_MODE` je hydratace async, takže se musí
dodržet pořadí `await _hydrateFromServer()` → `loadSettings()` (naplní pole IP kamer) → **teprve pak**
`autoConnect()` (WS). Kdyby se `autoConnect()` volal dřív (jako samostatné top-level volání), `onopen`
by přes `_sendCamConfigs()` poslal serveru **prázdnou IP** a PTZ by hlásilo „IP adresa není nastavena".
Proto `autoConnect()` žije uvnitř `_boot()` za `loadSettings()`, ne na top-level. (Fix 22. 11. 2026.)

---

## ptz_server.py — klíčové detaily

- **HTTP server appky** (`_AppHandler`, `run_app_server`, port **80** = `APP_PORT`, konfigurovatelné, bind `0.0.0.0`): servíruje
  HTML na `/` a datové API `GET /api/data` (vše najednou), `GET/PUT /api/data/<bucket>`
  (buckety `settings|slots|presets|persons`, atomický zápis temp+rename do `ptz_data/`,
  strop 128 MB, validace JSON). `_lan_ip()` po startu vypíše adresu pro ostatní zařízení.
- **Zámek nastavení (serverové heslo):** `POST /api/unlock {password}` → při shodě s `UI_PASSWORD`
  (default `32.19`, přepsatelné `ptz_data/ui_password.txt` nebo env `PTZ_UI_PASSWORD`) vrátí token
  (`secrets.token_hex`, drží se v paměti `_unlock_tokens` do restartu), jinak 401. Zápis
  **chráněných kbelíků** (`PROTECTED_BUCKETS = ('settings',)`) vyžaduje platný token v hlavičce
  `X-Unlock-Token`, jinak **403**. Čtení otevřené. Klient: `camsUnlock()` → `/api/unlock`,
  token uloží do `window._unlockToken` a `_srvPut` ho posílá při zápisu. Heslo není v klientském zdroji.
- WS server bind `0.0.0.0:8765` (dřív `localhost`), WHEP proxy bind `0.0.0.0:8890` (dřív `127.0.0.1`) — kvůli LAN přístupu
- `_open_app` otevírá `http://localhost/` (port `APP_PORT`, default 80; dřív `file://`)
- Každý PTZ příkaz běží jako samostatný `asyncio.ensure_future` task (aby stop nečekal za pomalým HTTP requestem)
- Příkazy pro danou kameru se serializují přes `cam_locks` (per-camera `asyncio.Lock`), aby stop nepředběhl move na síti
- `build_cgi_path`: pan/tilt stop → **`ptzstop`** (ne `stop`), bez parametru rychlosti
- **WHEP CORS proxy** (`_WhepProxyHandler`, `run_whep_proxy`, port **8890**, bind `0.0.0.0`) — obchází CORS MediaMTX pro náhled
- **VISCA-over-IP** (`visca_get_pos`, `visca_abs_move`, UDP 1259) + WS příkazy `getpos` / `absmove` pro sken po souřadnicích
- MediaMTX: auto-start při spuštění pokud existuje `mediamtx.yml`, auto-stop při ukončení
- `set_rtsp` WS příkaz: přepíše `mediamtx.yml` + restartuje MediaMTX
- `mediamtx.yml` obsahuje `webrtcAllowOrigin: '*'` (CORS pro file://)
- Při startu **sám otevře appku v prohlížeči** (`_open_app`, `threading.Timer(1.0,…)`) — stačí spustit server
- Systray menu: „Otevřít v prohlížeči", „Ukončit"
- Launchery: `start_ptz.bat` (s konzolí/logy), `start_ptz_bez_okna.vbs` (skrytě přes `pythonw`)

---

## Vyřešené problémy (historie)

| Problém | Řešení |
|---------|----------|
| Kamera nejde zastavit | **VYŘEŠENO:** pan/tilt stop je `?ptzcmd&ptzstop` (ne `stop`) — konvence PTZOptics/VHD, ověřeno `stop_test.py`. K tomu: PTZ příkazy jsou async tasks, stop se posílá 3× (0/150/400 ms), stop URL bez rychlosti, per-camera serializace přes `cam_locks`. |
| Duplikát presetů při přidání | `type="button"` na modal buttons, `state._saving` guard, kontrola duplicitního num |
| WebRTC stream nefungoval ve scan modalu | `ontrack` se nastavuje PŘED `createOffer`, čekání na ICE gathering, CORS v mediamtx.yml. **Navíc:** MediaMTX 1.20 neodpovídá na preflight OPTIONS z `file://` → přidán WHEP CORS proxy v serveru (port 8890). |
| Sken najížděl mimo sedadla | Joystick AVMatrix PKC3500 přepsal preset paměť kamery → přechod na sken „po souřadnicích" přes VISCA-over-IP (slotCoords, abs move). |
| Fotka sedadla měla detekční rámeček | Ořez `_faceCropPhoto` z čistého video zdroje, framing top-center. |
| face-api zaseknutí | Modely se načítají sériově s 30s timeoutem, progress feedback |
| Seat layout sloty neklikatelné | Click handler na všech slotech (i occupied) |
| Duplikáty console warnings (TF.js) | Potlačené přes console.warn override |
| face-api „Počítám embedding" zamrzne | **face-api.js@0.22.2 → @vladmandic/face-api@1.7.15** (kompatibilní s TF.js 4.x). MODEL_URL změněno na vladmandic váhy. Přidán 20s timeout do `_computeDescriptor`. Otestováno — funguje, tváře se rozpoznávají. |

---

## Aktuální stav

> Nejaktuálnější přehled stavu, čeká-na-čtvrtek bodů a dalšího směru je v **`ROADMAP.md`** a **`SESSION_HANDOFF.md`**. Tato sekce drží základní dořešené problémy.

### Zastavování kamery — VYŘEŠENO
- **Kořen problému:** pan/tilt stop CGI příkaz byl `?ptzcmd&stop`, ale VHD kamera (firmware PTZOptics/HuddleCam) chce **`?ptzcmd&ptzstop`**. Ověřeno přímým CGI testem (`stop_test.py`). Oprava v `build_cgi_path` (`ptz_server.py`): `'stop' → 'ptzstop'`.
- Doplňkové úpravy (zůstávají): per-camera `asyncio.Lock` (`cam_locks`) v serveru; v HTML skutečný **hold/release** (krátký klik ~350 ms a sám zastaví, držení jede dokud pustíš), stop se posílá 3× (0/150/400 ms).

### Face recognition — VYŘEŠENO
- Swap na `@vladmandic/face-api@1.7.15` (viz tabulka výše). Testovací tváře procházejí.

### Prostředí (Windows PC uživatele)
- **Python 3.12.10** doinstalovaný přes winget do `C:\Users\thome\AppData\Local\Programs\Python\Python312` (původní instalace byla rozbitá). Balíčky `websockets 16.1.1`, `pillow`, `pystray` — server naostro ověřen (WS 8765 odpovídá). Python přidán do user PATH.
- **Kamery na LAN:** CAM1 Pódium `192.168.1.51`, CAM2 Komentáře `192.168.1.52` — obě online (ping OK, HTTP 401, server `thttpd/2.25b`). Login default admin/admin, reálné heslo nastavené v appce.
- **GitHub CLI (`gh` 2.97)** nainstalovaný a přihlášený jako `tomeknawrat`.

### ⚠️ Cloud session vs. lokální kamery
Tento projekt reálně potřebuje **lokální síť ke kamerám + `ptz_server.py` běžící na tom PC v sále**. Cloud session (claude.ai/code) běží na vzdáleném stroji, takže na kamery ani na lokální server **nedosáhne** — hodí se na úpravy kódu, ale živé testování PTZ musí proběhnout lokálně na tom počítači.

---

## Ostatní nedořešené problémy

1. **Duplikát preset karet** — `savePresetModal` se volá jednou (potvrzeno přes console.trace), `push` proběhne jednou (0→1), ale na obrazovce jsou 2 karty. Podezření: `loadPresets()` doběhne asynchronně po save a překreslí s duplikátem z IndexedDB (kde můžou být staré duplikáty z předchozích bugů). **Doporučené řešení:** v Edge F12 → Application → IndexedDB → `ptz_controller` → Delete database, pak zkusit znovu.

---

## Verzování a soubory

Projekt je nyní **git repozitář** na GitHubu:
- Remote: `https://github.com/tomeknawrat/claudecode.git`, větev **`ptzcameracontroller`**
- `SL Meeting_Ovládání PTZ kamer.html` — hlavní appka
- `ptz_server.py` — WS server
- `mediamtx.yml` je v `.gitignore` (auto-generovaný serverem)

Při pokračování: repo je zdroj pravdy, netřeba přikládat soubory ručně.

---

## Jazyk

Celý projekt (kód, komentáře, UI, dokumentace) je v **češtině**. Technické identifikátory v kódu (názvy proměnných/funkcí, CGI příkazy, HTML ID/třídy) zůstávají v angličtině.
