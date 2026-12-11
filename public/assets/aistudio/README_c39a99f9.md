# PostgreSQL — schemat katalogu DavisPorn

**Dostęp do działającej lokalnej bazy i panelu WWW:** [LOCAL_ADMIN.md](LOCAL_ADMIN.md). PostgreSQL jest dostępny na `127.0.0.1:5433`, panel Adminer na `http://127.0.0.1:8081/`. Baza `davisporn_dev` zawiera 34 tabele w schemacie `davisporn`; dane i hasła są poza repozytorium. Na pulpicie są skróty do panelu i danych logowania.

Status: **schemat zweryfikowany statycznie i wykonany w odizolowanym lokalnym PostgreSQL 18.6**. Wszystkie **168/168 testów runtime przeszły**. Zakres obejmuje schemat, mapowanie 97 nazw pól i autoryzowane później testy na syntetycznych rekordach. Nie zmieniono aplikacji, SQLite, routingu ani produkcji; nie wykonano migracji istniejących danych. Instancja testowa została zatrzymana i usunięta.

## Pliki

| Plik | Zawartość |
|---|---|
| `schema.sql` | Transakcyjny bootstrap pustego schematu `davisporn`: tabele, klucze, ograniczenia i indeksy. |
| `catalog.csv` | Bajtowa kopia katalogu wejściowego; źródło danych do mapowania. |
| `field_mapping.csv` | Dokładnie 97 nazw pól; zbiorcze cele, konteksty, reguły i pochodzenie. |
| `source_field_mapping.csv` | Dokładnie 365 mapowań zależnych od konkretnego źródła i typu encji. |
| `generate_mappings.py` | Deterministyczne odtworzenie mapowań i tryb `--check` bez zapisu. Nie jest importerem. |
| `validate_schema.py` | Statyczna walidacja DDL i mapowań bez połączenia z bazą. |
| `test_validator.py` | Przypadki poprawne i błędne sprawdzające działanie walidatora offline. |
| `validation.json` | Wynik wykonanej walidacji statycznej. |
| `runtime_cases.sql` | Syntetyczne rekordy wszystkich 34 tabel i testy zachowania ograniczeń. |
| `run_runtime_tests.py` | Tworzenie, uruchomienie i usunięcie prywatnego klastra PostgreSQL w lokalnym WSL. |
| `runtime_validation.json` | Rzeczywiste wyniki wszystkich 168 testów, dane środowiska i potwierdzenie cleanup. |
| `runtime_validation.postgres.log` | Log uruchomienia i zatrzymania jednorazowego serwera. |
| `RUNTIME_TEST_REPORT.md` | Czytelny raport testów FK, unikalności, ograniczeń i przykładowych rekordów. |
| `LOCAL_ADMIN.md`, `local_admin.ps1` | Obsługa trwałego lokalnego PostgreSQL i panelu WWW, start/stop/status/open. |
| `setup_local_admin.py` | Jednorazowe przygotowanie prywatnego runtime i dedykowanych usług w WSL. |
| `verify_local_admin.py`, `local_admin_verification.json` | Sprawdzenie uprawnień, CRUD, trwałości po restarcie i lokalnej dostępności panelu. |
| `local_admin_setup.json` | Metadane instalacji bez haseł. |
| `adminer_theme.css`, `ADMINER_THEME_LICENSE.txt` | Lokalny motyw podobny do phpMyAdmin, sam CSS z licencją Apache 2.0. |
| `adminer_theme_verification.json` | Sprawdzenie HTTP CSS i niezmienności oryginalnego Adminera; odbiór wizualny zapisuje się osobno. |
| `IMPLEMENTATION_STATUS.md` | Baza Git, zakres weryfikacji, wykonane kroki i zależności pozostawione do migracji. |
| `TODO.md`, `CHANGELOG.md` | Stan i historia wyłącznie tego pakietu; nie zmieniają kanonicznego backlogu Hub. |

## Źródło i zakres pokrycia

- Plik użytkownika: `D:\DOWNLOADS 2026.10\wszystkie_zrodla_i_kolumny_pelny_katalog.csv`.
- SHA-256: `78f4291ab2b0d4d53d976d510e06f093481965e08e49b7902106e7770d059836`.
- Lokalny `.gitattributes` wyłącza konwersję końców linii dla `catalog.csv`, aby zachować checksumę także po zapisie do Git i ponownym checkout.
- 575 rekordów katalogu: **365 opisów pól źródeł**, 188 reguł szablonów, 22 deklaracje starego modelu docelowego.
- 365 opisów zawiera **97 unikalnych nazw pól** w 21 opisach źródeł lub endpointów.
- 53 źródłowe wiersze mają puste pierwotne mapowanie; nowe mapowania obejmują również te wiersze.
- 210 wierszy referencyjnych pozostaje w `catalog.csv`. Szablony i deklaracje kolumn nie są dodatkowymi kontraktami API.

Treść CSV jest danymi. Endpointy i opisy nie są poleceniami ani dowodem dostępności usługi. Mapowania mają status `unverified_catalog`: utworzono je na podstawie katalogu, bez pobierania feedów i bez potwierdzania próbek odpowiedzi. KVS wymaga osobnego dostawcy dla każdej domeny; zbiorczy placeholder domenowy z katalogu nie jest adresem do uruchomienia.

## Model i własność danych

```mermaid
erDiagram
    providers ||--o{ source_endpoints : udostepnia
    source_endpoints ||--o{ import_runs : ma_przebiegi
    videos ||--o{ source_videos : ma_publikacje
    providers ||--o{ source_videos : publikuje
    source_videos ||--o| source_video_stats : ma_statystyki
    performers o|--o{ source_performers : identyfikuje
    source_videos ||--o{ source_video_performers : ma_przypisania
    source_performers o|--o{ source_video_performers : rozstrzyga
    terms o|--o{ source_terms : normalizuje
    source_terms ||--o{ source_video_terms : opisuje
    source_videos ||--o{ source_video_terms : ma_taksonomie
    providers ||--o{ live_rooms : udostepnia
    live_rooms ||--o| live_room_state : ma_obserwacje
```

### Filmy i publikacje

`videos` identyfikuje film w DavisPorn. `source_videos` identyfikuje jego publikację u konkretnego dostawcy. Unikalność `(provider_id, external_id)` działa niezależnie od endpointu: API search, API details, CSV i RSS tego samego dostawcy aktualizują tę samą publikację.

Wartości w `videos` są wybranymi danymi prezentacyjnymi. Publikacje zachowują własne tytuły, opisy, czas, daty, jakość i dostępność. Powiązanie kopii między dostawcami wymaga potwierdzenia tożsamości materiału. Tytuł i czas trwania są sygnałami do przeglądu, a nie samodzielnym kluczem deduplikacji. Na początku jedna publikacja może należeć do jednego nowego filmu.

Wewnętrzne klucze są numeryczne. Identyfikatory dostawców mają typ `TEXT`; dopuszczalne są hashe, viewkeys i zera wiodące. `source_video_identifiers` przechowuje alternatywne ID. Identyfikator wywnioskowany z miniatury nie zastępuje potwierdzonego ID. Brak stabilnego ID wymaga jawnej reguły adaptera lub odrzucenia rekordu; nie należy tworzyć tożsamości z tytułu.

### Wykonawcy, taksonomia i organizacje

`source_performers` zachowuje profil konkretnego dostawcy. Powiązanie z `performers` może pozostać nierozstrzygnięte. Sam pseudonim nie potwierdza tożsamości osób na różnych platformach. `performer_profiles` przechowuje profil redakcyjny, a obserwacje zachowują źródło i konflikty wartości.

Kategorie i tagi dostawców trafiają do `source_terms`; przypisanie do wspólnego `terms` jest osobnym krokiem. Powiązania filmów, profili i pokojów live są relacjami, co umożliwia aktualizowanie przypisań danego źródła. Organizacje i ich profile źródłowe rozróżniają role studia, kanału, sponsora, autora i źródła treści.

### Kamery i media

`live_rooms` przechowuje tożsamość i adresy pokoju. `live_room_state` przechowuje ostatnią obserwację transmisji. `viewer_count` nie jest liczbą odsłon filmu. `room_subject` nie zastępuje stabilnego `username`. Pokój może być przypisany do kilku profili.

`media_assets` przechowuje URL i opis zasobu, a nie zawartość pliku. Zasób ma dokładnie jednego właściciela wskazanego przez FK. Role rozróżniają awatar, miniaturę, klatkę, podgląd i zdjęcie profilowe. Zmienne snapshoty live nie powinny tworzyć nieograniczonej historii rekordów.

## Odczyt mapowań

Pliki są kodowane w UTF-8 i używają separatora przecinkowego zgodnego z CSV. Komórka `targets` jest tablicą JSON, np.:

```json
[{"table":"source_video_stats","column":"view_count"}]
```

`json_path`, jeśli występuje, wskazuje zachowanie wartości wewnątrz `JSONB`. Nazwa tabeli jest względna wobec schematu `davisporn`. Kilka celów może oznaczać rozdzielenie wartości lub alternatywę wybieraną przez adapter; szczegóły opisuje `transform`.

- `catalog_row` / `source_rows`: numery w oryginalnym CSV, z nagłówkiem w wierszu 1.
- `entity_type`: kontekst rekordu, np. film, profil, pokój, kategoria, usunięcie lub oEmbed.
- `rule_id` / `rule_ids`: identyfikator semantycznej reguły mapowania.
- `precedence`: kolejność wyboru aliasów; nie kolejność kolumn w CSV.
- `null_policy`: obsługa braku, wartości pustej i jawnego wyczyszczenia.
- `original_target`: pierwotna sugestia z katalogu, zachowana do porównania.

Do implementacji adaptera służy `source_field_mapping.csv`. Zbiorcze `field_mapping.csv` jest indeksem wszystkich nazw; nie należy używać jednej globalnej reguły dla homonimów takich jak `views`, `title`, `url` czy `status`.

## Kontrakt przyszłego importera

Ten pakiet definiuje schemat i specyfikację mapowania. Nie implementuje pobierania danych, UPSERT-ów, scalania encji ani synchronizacji projekcji. W przyszłym importerze obowiązują następujące reguły:

1. Endpoint i wersja mapowania są zapisywane w `import_runs`. Przebieg ma ograniczone retry, kursor, stan kompletności i blokadę zapobiegającą nakładaniu pracy.
2. Przed normalizacją rekord trafia do stagingu z typem encji, referencją do wiersza i payloadem. Odrzucenie ma kod błędu i referencję do przebiegu.
3. Walidacja identyfikatora, jednostek, skali ocen i formatu dat poprzedza UPSERT. Pochodzenie identyfikatora dostawcy jest ustalane z konfiguracji endpointu i sprawdzane z payloadem.
4. Brak pola w odpowiedzi nie oznacza wyczyszczenia starej wartości. Jawne wyczyszczenie rozpoznaje adapter. `NULL` nie jest automatycznie zastępowane zerem lub `false`.
5. Starsza obserwacja nie nadpisuje nowszej. Metadane, statystyki i stan dostępności mają odrębne znaczenie i moment obserwacji. Pominięcie istniejącego rekordu nie może uniemożliwiać aktualizacji jego statystyk.
6. Potwierdzone usunięcie zapisuje tombstone nawet przed pierwszym importem filmu. Starszy dump nie może samodzielnie cofnąć usunięcia. Tombstone jest sprawdzany w tej samej transakcji co aktualizacja rekordu; sam FK nie realizuje tej polityki.
7. Brak w ograniczonym lub niepełnym feedzie nie potwierdza usunięcia ani offline. Po wygaśnięciu obserwacji live aplikacja traktuje stan jako `unknown`. Upływ czasu nie aktualizuje wiersza samoczynnie.
8. Ręczne korekty i blokady pól mają pierwszeństwo przed automatycznym wyborem wartości. Schemat zachowuje te dane; przyszły mechanizm zapisu musi respektować blokady.
9. Zmiany danych źródłowych odświeżają wybrane wartości prezentacyjne i dokument wyszukiwania w kontrolowanym kroku. Aktualizacja relacji nie uruchamia w tym pakiecie automatycznych triggerów agregujących cały katalog.
10. Statystyki dostawców nie są sumowane jako liczba odtworzeń w DavisPorn. Ranking wymaga jawnej metody wyboru źródła i normalizacji.

### Daty, liczby i jakość

- Znany moment publikacji: `published_at TIMESTAMPTZ`.
- Sama data: `published_date DATE`.
- Czas lokalny o nieznanej strefie: `published_local_at TIMESTAMP`; bez zgadywania UTC.
- `publication_precision`, `publication_origin` i `raw_published_value` zachowują ograniczenia danych. Datę z katalogu miniatury oznacza się jako wywnioskowaną.
- Czas trwania jest przechowywany w sekundach. `length_min` jest formatem wejściowym lub prezentacyjnym. Adapter rozstrzyga sekundy, minuty i `mm:ss`.
- Liczniki mają typ `BIGINT`, są nieujemne i dopuszczają brak wiedzy jako `NULL`.
- Ocena znormalizowana powstaje dopiero po weryfikacji skali i znaczenia oceny. Nieznana skala daje `NULL`; procent pozytywnych ocen i średnia gwiazdek mogą wymagać osobnej interpretacji rankingowej.
- `HD` nie wyznacza dokładnej rozdzielczości. `max_width` i `max_height` pozostają `NULL`, gdy źródło jej nie podaje.
- Wartości HTML są danymi wejściowymi. Ich zachowanie w bazie nie upoważnia do renderowania. URL odtwarzacza wymaga walidacji dostawcy, a HTML sanitacji i zgodności z polityką osadzania aplikacji.

### Retencja i zgodność danych

`raw_payload JSONB` zachowuje sparsowane dane, ale JSONB nie zachowuje białych znaków, kolejności ani powtarzających się kluczy. Bajtowy materiał wejściowy należy przechowywać osobno, ze wskazaniem `artifact_uri`, checksumą i retencją. Surowe rekordy stagingu nie są nieograniczoną historią każdej aktualizacji.

Nie należy zapisywać tokenów, haseł ani podpisanych adresów z sekretami w konfiguracji endpointów, payloadach diagnostycznych ani logach. `credentials_ref`, jeżeli używane, jest nazwą odwołania do sekretu poza bazą. Dane profilowe są zachowywane z ich oryginalnym znaczeniem; tekstowego wieku nie wolno zamieniać w wymyśloną datę urodzenia.

## Walidacja bez uruchamiania SQL

Wykonana kontrola korzysta z **pglast 8.9**, z parserem PostgreSQL **18.6**. Jest to parsowanie i analiza AST; nie obejmuje wykonania ograniczeń przez serwer PostgreSQL. Pakiet nie wymaga uruchomionego serwera ani Docker.

Powtórzenie walidacji w PowerShell, z katalogu głównego tego worktree:

```powershell
$taskParserDir = Join-Path $env:TEMP 'davisporn-postgresql-parser-20261206'
python -B database/postgresql/generate_mappings.py --check
python -B database/postgresql/validate_schema.py --parser-path $taskParserDir
$env:PYTHONPATH = $taskParserDir
python -B database/postgresql/test_validator.py
git diff --check
```

Parser został zainstalowany w osobnym katalogu tymczasowym, bez zmiany zależności aplikacji. Jeśli katalog został usunięty, instalacja narzędzia do ponownej walidacji:

```powershell
python -m pip install --only-binary=:all: --target $taskParserDir pglast==8.9
```

Walidator sprawdza checksumę i liczebności katalogu, pokrycie 97/365, pochodzenie mapowań, istnienie tabel i kolumn docelowych, składnię SQL, PK, cele i zgodność typów FK, unikalność celów FK oraz indeksy kolumn referencyjnych. Nie wykonuje połączeń z bazą ani żądań do dostawców. `--report` zapisuje wyłącznie raport JSON w podanej ścieżce.

## Granica wdrożenia i migracja istniejącej aplikacji

`schema.sql` jest jednorazowym bootstrapem **pustego schematu**, a nie migracją istniejącej bazy. Używa jawnej przestrzeni nazw, nie usuwa tabel i nie maskuje istniejącego schematu przez `IF NOT EXISTS`. Nie należy dodawać go do automatycznego startu aplikacji lub istniejącego deployu.

Obecna aplikacja używa SQLite i indeksów opartych o `rowid`. Przyszła migracja wymaga spójnego snapshotu, `legacy_video_map`, przeniesienia profili, korekt i historii decyzji Auto-Taggera oraz odtworzenia FTS, cache i indeksów pochodnych. `video_routes` zachowuje istniejące adresy `/{source}/{slug}/`; zmiana slugów nie może wynikać z automatycznej zmiany tytułu. Przed przełączeniem trzeba sprawdzić sitemapę, canonicale, przekierowania i nieistniejące zasoby.

Testy wykonania DDL i ograniczeń w izolowanej bazie zostały przeprowadzone po osobnym zleceniu użytkownika. Pozostają oddzielnymi etapami: próbki rzeczywistych kontraktów dostawców, implementacja adapterów, próbna migracja istniejących danych, pomiary zapytań na reprezentatywnym wolumenie, plan rollback oraz autoryzacja przełączenia.

## Testy w rzeczywistym lokalnym PostgreSQL

Wynik: **168/168 PASS** na PostgreSQL **18.6**, Ubuntu 26.04 w WSL. Schemat wykonał się bez poprawek. Szczegóły znajdują się w `RUNTIME_TEST_REPORT.md` i `runtime_validation.json`. Dotychczasowy `validation.json` pozostaje raportem wcześniejszej walidacji statycznej.

Powtórzenie testów z katalogu głównego worktree:

```powershell
python -B database/postgresql/run_runtime_tests.py --distro Ubuntu
```

Runner wymaga lokalnego WSL Ubuntu z pakietami dostępnymi w repozytorium wskazanym w skrypcie. Pobiera przypięty PostgreSQL 18.6 i zależności przez `apt-get download`, rozpakowuje je w unikalnym `/tmp/davisporn-pg-runtime-XXXXXXXX`, bez instalacji systemowej i skryptów postinst. Nie uruchamia Dockera ani istniejących usług.

Każde uruchomienie tworzy nowy klaster, wyłącza TCP (`listen_addresses=''`), używa prywatnego Unix socketu i minimalnego środowiska bez odziedziczonych ustawień połączeń. Runner nie przyjmuje DSN ani adresu istniejącej bazy. Przed DDL potwierdza katalog danych i tożsamość połączenia. Weryfikuje sumę schematu względem raportu statycznego.

Suite zapisuje syntetyczne dane w transakcji i wykonuje `ROLLBACK`. Runner w osobnej sesji sprawdza następnie zero rekordów we wszystkich 34 tabelach, zatrzymuje dokładnie swój serwer i usuwa zweryfikowany katalog tymczasowy. Raport potwierdza oba etapy cleanup. Nie wykonuje połączeń do dostawców, SQLite ani produkcji.

Testy negatywne wymagają konkretnego SQLSTATE. Odrzucenia są obsługiwane w podtransakcjach i zapisane w raporcie JSON; nie muszą pojawiać się jako komunikaty `ERROR` w logu serwera. O wyniku decydują asercje i raport.

## Źródła techniczne

- [PostgreSQL: ograniczenia i klucze obce](https://www.postgresql.org/docs/18/ddl-constraints.html).
- [PostgreSQL: typy liczbowe](https://www.postgresql.org/docs/18/datatype-numeric.html).
- [PostgreSQL: daty i strefy czasowe](https://www.postgresql.org/docs/18/datatype-datetime.html).
- [PostgreSQL: JSONB i jego ograniczenia](https://www.postgresql.org/docs/18/datatype-json.html).
- [PostgreSQL: indeksy wyszukiwania tekstowego](https://www.postgresql.org/docs/18/textsearch-indexes.html).
- [pglast: parser SQL użyty wyłącznie do walidacji offline](https://pypi.org/project/pglast/).
