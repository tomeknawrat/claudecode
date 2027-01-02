# Bible Bee

Online vědomostní hra ve stylu televizních kvízů se šestiúhelníky. Hráči odpovídají na biblické otázky podle počátečních písmen a snaží se spojit všechny tři strany pole.

- Sám hrajete trénink, dva hráči duel na jednom zařízení nebo po síti, 3 až 16 hráčů turnaj od osmifinále (aspoň 9 hráčů), čtvrtfinále (aspoň 5) nebo semifinále (aspoň 3) po finále a zápas o 3. místo. Kdo nemá soupeře, postupuje automaticky, na konci je pořadí všech. Kdo zrovna nehraje, může kdykoli přepínat mezi zápasy kola.
- Jeden hráč založí hru, ostatní se připojí kódem, odkazem nebo QR kódem. Další zařízení (třeba televize) mohou hru sledovat.
- 1105 otázek ve třech obtížnostech a osmi tématech, která se ve hře míchají, a 103 otázek ano/ne pro černá pole.
- Hra pro děti má vlastní výběr 140 lehkých otázek a 54 otázek ano/ne.
- Hra je česky, anglicky, norsky, polsky a slovensky (přepínač CS/EN/NO/PL/SK vpravo nahoře). Při první návštěvě se řídí jazykem prohlížeče. Hráči v jedné místnosti hrají v jazyce, ve kterém byla založena.
- Otázky vycházejí z Překladu nového světa a stránek jw.org. U každé odpovědi je odkaz na zdroj.

Soukromý projekt, není to oficiální aplikace svědků Jehovových.

## Nasazení na Render

1. Přihlaste se na [render.com](https://render.com) přes GitHub.
2. Zvolte **New → Blueprint** a vyberte tento repozitář a větev. Nastavení se načte z `render.yaml`.
3. Potvrďte **Apply**. Po nasazení dostanete adresu `https://….onrender.com`.

Bezplatná verze po 15 minutách bez provozu usne a první načtení pak trvá asi minutu. Rozehrané hry jsou jen v paměti serveru, po uspání nebo novém nasazení zaniknou.

## Spuštění u sebe

Potřebujete Node.js 20 nebo novější.

```
npm install
npm start      # http://localhost:3000
npm test
```

## Čtení nahlas

Všechny české otázky a odpovědi jsou namluvené (hlas Zazy z ElevenLabs, jen pro nekomerční použití): otázky v `public/hlas/<id>.mp3`, odpovědi v `public/odpovedi/<hash odpovědi>.mp3`. U ano/ne se čte jen vysvětlení pod odpovědí, pokud ho otázka má. Čtou se samy, dokud hráč ikonou reproduktoru neztlumí všechny zvuky. Otázka bez nahrávky se nečte. Id závisí na znění: po přepsání otázky nebo odpovědi test ohlásí osiřelou nahrávku, kterou je potřeba smazat a případně namluvit znovu.

## Zvuky a hlas

Znělky a tikání v `public/zvuky/` jsou vlastní, uvítání v `uvitani3.mp3` a hlášky `spravne.mp3` a `spatne.mp3` mluví Zazy. Po správné odpovědi zazní i ta odpověď, u otázek ano/ne jen hláška. Zvuky prohlížeč drží den v paměti, změněný soubor proto přejmenujte. Když některé zařízení otázku předčítá, server spustí odpočet až po dočtení (nejpozději po 20 s). Odpovědi hlasem rozpoznává prohlížeč.

## Jazykové verze

- Texty rozhraní a pravidel jsou v `public/texty.js`, otázky v `otazky/` (česky) a `otazky/en/`, `otazky/no/`, `otazky/pl/`, `otazky/sk/`. Každá verze je ověřená podle Překladu nového světa a publikací na wol.jw.org a jw.org v daném jazyce.
- Soubory všech jazyků mají stejné otázky na stejných řádcích. Když otázku přidáte nebo zrušíte, udělejte to ve všech, jinak test neprojde.
- Namluvená je jen čeština. Ostatní jazyky hrají `znelka.mp3` bez hlasu, tikání a místo hlášek `ton-spravne.mp3` a `ton-spatne.mp3`.
- Pozvánka má v odkazu jazyk místnosti (`&lang=pl`).

## Úprava otázek

Dětská hra používá výběr v `otazky/deti.txt`. Jsou v něm přesná znění otázek z ostatních souborů, takže po přepsání otázky je potřeba upravit i tento seznam.

Otázky jsou v textových souborech ve složce `otazky/`, na každém řádku jedna:

```
obtížnost 1–3|otázka|odpověď|zdroj|další uznávané odpovědi;oddělené;středníkem
1|Kdo postavil archu?|Noe|1:6:13-14|
```

Zdroj je `kniha:kapitola:verš` (1 = 1. Mojžíšova, 66 = Zjevení). Po úpravě spusťte `npm test`.
