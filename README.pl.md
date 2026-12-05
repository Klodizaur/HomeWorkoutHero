🇬🇧 English: [README.md](README.md)

<p align="center">
  <img src="client/public/logo.png" alt="Logo HomeWorkoutHero" width="120"/>
</p>
<h1 align="center">HomeWorkoutHero</h1>
<p align="center"><b>Twoje filmy, twój plan, twoje tempo.</b><br/>Darmowy planer domowych treningów, który działa na twoim komputerze.</p>

<p align="center">
  <a href="https://homeworkouthero.com">Strona</a> ·
  <a href="https://github.com/Klodizaur/HomeWorkoutHero/releases">Pobierz</a> ·
  <a href="https://bigdeckit.gitbook.io/homeworkouthero-pl">Poradnik</a> ·
  <a href="https://bigdeckit.gitbook.io/homeworkouthero">Guide (EN)</a>
</p>

![Ekran główny HomeWorkoutHero](./screenshots/pl/home.jpg)

## Co to jest?

Masz folder pełen filmów treningowych (albo ulubione treningi na YouTube) i plan w głowie lub w arkuszu. HomeWorkoutHero łączy jedno z drugim: wybierasz plan, klikasz **Rozpocznij trening** i leci dzisiejszy trening. Aplikacja pamięta, gdzie jesteś w planie, co już za tobą i jak poszło.

Bez kont, bez subskrypcji, bez chmury. Wszystko zostaje na twoim komputerze.

## Pobierz

Najnowszy plik **macOS** (Apple Silicon) `.dmg` albo **Windows** `.exe` znajdziesz na [stronie Releases](https://github.com/Klodizaur/HomeWorkoutHero/releases). Instalujesz, otwierasz, wskazujesz folder z filmami i gotowe. Bez terminala.

Pierwszy raz? [Poradnik](https://bigdeckit.gitbook.io/homeworkouthero-pl) przeprowadzi cię przez wszystko krok po kroku.

## Krótka wycieczka

### Plany pod twoje życie

Zbuduj własny plan, zaimportuj go z arkusza albo weź darmowy. **Plan główny** i **plan dodatkowy** mogą działać równolegle, np. program siłowy plus codzienne rozciąganie.

![Twoje plany](./screenshots/pl/plans.jpg)

### Darmowe plany, gotowe od ręki

Przeglądaj bibliotekę darmowych planów w aplikacji (albo na [homeworkouthero.com/plans](https://homeworkouthero.com/plans)) i dodaj plan jednym kliknięciem. Plany w twoim języku są na początku, a w pełnej bibliotece możesz filtrować po języku.

![Biblioteka darmowych planów](./screenshots/pl/free-plans.jpg)

### Kreator planu

Przeciągaj filmy na kolejne dni, dodawaj aktywności typu „spacer 30 min” albo wpis zastępczy, jeśli film jeszcze nie jest wybrany. Ustaw własny **rytm treningów**: 3 dni treningu / 1 wolny, 5 / 2, jak ci pasuje. Jest też opcjonalny pomocnik AI na dobry początek.

![Kreator planu](./screenshots/pl/builder.jpg)

### Kalendarz

Zobacz, co cię czeka, w widoku **Taśma**, **Tydzień** albo **Siatka**.

![Kalendarz](./screenshots/pl/calendar.jpg)

### Na luzie

Gorszy dzień, okres albo po prostu potrzeba przerwy? **Zamień dni** zmienia najbliższe 1–14 dni na odpoczynek albo lżejszy plan, a twój plan poczeka i wróci potem. Bez wyrzutów sumienia.

![Na luzie](./screenshots/pl/take-it-easy.jpg)

### Wbudowany odtwarzacz

Odtwarza filmy z dysku i linki z YouTube. Zapętl trening z przerwami między rundami, a na koniec oznacz go jako zrobiony.

![Odtwarzacz](./screenshots/pl/player.jpg)

### Biblioteka filmów

Wskaż folder, a aplikacja sama znajdzie filmy. Taguj je, układaj w tematy, przypinaj ulubione foldery i przeszukuj wszystko. Playlisty YouTube trafiają do biblioteki jako albumy i same sprawdzają, czy są nowe filmy.

![Biblioteka filmów](./screenshots/pl/library.jpg)

### Dziennik treningów

Każdy skończony trening ląduje tutaj, razem ze statystykami, podsumowaniem tego, co było trenowane, i samopoczuciem.

![Dziennik treningów](./screenshots/pl/log.jpg)

### Po swojemu

8 motywów (tak, jest też Dyniowe pole 🎃), angielski i polski, profile z opcjonalnym PIN-em dla każdego domownika, kopie zapasowe i codzienne przypomnienie na komputerze.

![Motywy](./screenshots/pl/themes.jpg)

## Na telefonie, tablecie i telewizorze

Włącz **Udostępnianie w sieci domowej** w Ustawieniach i otwórz aplikację na dowolnym telefonie albo tablecie w tej samej sieci Wi-Fi. Jest też aplikacja na **Android TV / Fire TV**, żeby ćwiczyć przed dużym ekranem. Plik APK znajdziesz w [Releases](https://github.com/Klodizaur/HomeWorkoutHero/releases) (instalacja opisana w [tv/README.md](tv/README.md)).

## Import z arkusza

Plan siedzi w Google Sheets albo Excelu? Wyeksportuj go jako `.csv` lub `.tsv` i zaimportuj. Dwa przykładowe pliki są w [`example_workout_sheets/`](example_workout_sheets/):

- **Jeden film na wiersz**: kolumna z tygodniem, potem po jednej komórce na trening.
- **Kilka filmów dziennie**: każdy dzień to kolumna, każdy wiersz to część treningu (rozgrzewka, ćwiczenie 1, rozciąganie…).

Kilka wskazówek:

- Nazywaj komórki tak jak pliki z filmami, żeby aplikacja mogła je dopasować („30min Cardio” → `30min Cardio.mp4`).
- Pusta komórka albo `—` oznacza dzień odpoczynku.
- Zaimportowany plan nie startuje od razu. Uruchom go, kiedy chcesz, i wybierz datę.
- Podpowiedź: daj asystentowi AI przykładowy plik i listę swoich filmów, i poproś o plan w tym samym formacie.

Więcej w [poradniku](https://bigdeckit.gitbook.io/homeworkouthero-pl).

## O filmach

HomeWorkoutHero nie zawiera żadnych filmów. Korzystasz z własnych, więc używaj tylko tego, do czego masz prawo:

- ✅ własne nagrania, darmowe treningi i domena publiczna, linki z YouTube, kupione treningi albo takie, które autor pozwala używać prywatnie
- ❌ pirackie programy i płatne treści bez praw do nich

Skąd bierzesz filmy i jak ich używasz, to twoja sprawa, i to po twojej stronie jest przestrzeganie praw autorskich i zasad twórców.

## Dla programistów

Potrzebny jest **Node.js 20+**.

```bash
npm install
```

```bash
npm run dev
```

Serwer startuje na `http://localhost:3000`, a aplikacja na `http://localhost:5173`.

Co gdzie jest:

- `client/`: aplikacja (React, Vite, TypeScript)
- `server/`: API (Fastify, SQLite)
- `desktop/`: aplikacja na macOS/Windows (Electron), zobacz [desktop/README.md](desktop/README.md)
- `tv/`: aplikacja na Android TV, zobacz [tv/README.md](tv/README.md)
- `example_workout_sheets/`: przykładowe pliki do importu

Pomysły, błędy, pull requesty: wszystko mile widziane. Śmiało otwieraj [zgłoszenia](https://github.com/Klodizaur/HomeWorkoutHero/issues).

## Pomoc

- 📖 Poradnik: [Polski](https://bigdeckit.gitbook.io/homeworkouthero-pl) · [English](https://bigdeckit.gitbook.io/homeworkouthero)
- ✉️ E-mail: [support@homeworkouthero.com](mailto:support@homeworkouthero.com)
- 🐛 Błędy i pomysły: [zgłoszenia na GitHubie](https://github.com/Klodizaur/HomeWorkoutHero/issues)

## Licencja

**HomeWorkoutHero Community License**. W skrócie:

- ✅ używaj, zmieniaj, dziel się zmianami, wspieraj projekt
- ❌ nie sprzedawaj, nie oferuj jako płatnej usługi, nie buduj na tym komercyjnego produktu bez zgody i nie usuwaj informacji o autorstwie

Pełna treść w [LICENSE](LICENSE). Licencje komercyjne: hello@bigdeckit.com.

---

Zrobione z 💪 przez **Klaudię Krzos**: [LinkedIn](https://www.linkedin.com/in/klaudiacreativestuff/) · [GitHub](https://github.com/Klodizaur)
