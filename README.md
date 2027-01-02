# Bible Bee

Online vědomostní hra ve stylu televizních kvízů se šestiúhelníky. Hráči odpovídají na biblické otázky podle počátečních písmen a snaží se spojit všechny tři strany pole.

- Sám hrajete trénink, dva hráči duel na jednom zařízení nebo po síti, čtyři hráči turnaj: dvě souběžná semifinále a finále.
- Jeden hráč založí hru, ostatní se připojí kódem, odkazem nebo QR kódem. Další zařízení (třeba televize) mohou hru sledovat.
- 1105 otázek ve třech obtížnostech a osmi tématech, která se ve hře míchají, a 103 otázek ano/ne pro černá pole.
- Hra pro děti má vlastní výběr 140 lehkých otázek a 54 otázek ano/ne.
- Otázky vycházejí z Překladu nového světa a stránek jw.org. U každé odpovědi je odkaz na zdroj.

Soukromý projekt, není to oficiální aplikace svědků Jehovových ani České televize.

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

Nahrávky otázek jsou v `public/hlas/<id>.mp3` (hlas Zazy z ElevenLabs, jen pro nekomerční použití). Otázku bez nahrávky přečte český hlas zařízení. Id závisí na znění: po přepsání otázky test ohlásí osiřelou nahrávku, kterou je potřeba smazat a případně namluvit znovu.

## Zvuky a hlas

Znělky a tikání v `public/zvuky/` jsou vlastní. Hlášky „Ano, správně!“ a „Ne, tohle není správná odpověď.“ se přehrají z `ano.mp3` a `ne.mp3`, a dokud tam nejsou, řekne je hlas zařízení. Když některé zařízení otázku předčítá, server spustí odpočet až po dočtení (nejpozději po 20 s). Odpovědi hlasem rozpoznává prohlížeč.

## Úprava otázek

Dětská hra používá výběr v `otazky/deti.txt`. Jsou v něm přesná znění otázek z ostatních souborů, takže po přepsání otázky je potřeba upravit i tento seznam.

Otázky jsou v textových souborech ve složce `otazky/`, na každém řádku jedna:

```
obtížnost 1–3|otázka|odpověď|zdroj|další uznávané odpovědi;oddělené;středníkem
1|Kdo postavil archu?|Noe|1:6:13-14|
```

Zdroj je `kniha:kapitola:verš` (1 = 1. Mojžíšova, 66 = Zjevení). Po úpravě spusťte `npm test`.
