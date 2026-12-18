# LMSGeoMapPlugin — Geo Mapa 1.2.0

Geo Mapa to wtyczka do LMS dostępna w menu **Osprzęt sieciowy → Geo Mapa**. Pokazuje węzły, urządzenia, komputery klientów i połączenia na interaktywnej mapie. Pozwala edytować trasy, wyznaczać współrzędne GPS i tworzyć grupy klientów z zaznaczonego obszaru. Opcjonalny kolektor GPON pobiera przez SNMP statusy ONT i pomiary sygnału optycznego.

**Wersja 1.2.0** · [Instalacja](#instalacja) · [Kolektor GPON](#kolektor-gpon) · [Edycja infrastruktury](#edycja-infrastruktury) · [Komputery i GPON](#komputery-i-gpon)

## Tworzenie grupy klientów z mapy

1. Wybierz „Utwórz grupę klientów”. Geo Mapa włączy warstwę komputerów. Klikaj kolejne wierzchołki wielokąta.
2. Kliknij pierwszy punkt lub „Sprawdź listę klientów”. Wystarczy jeden widoczny po filtrach komputer klienta z GPS wewnątrz lub na granicy obszaru. Lista pomija usuniętych i niedostępnych klientów.
3. Każdy klient występuje raz według ID. Obok widzisz jego zaznaczone komputery. Odznaczenie pozycji wyklucza całego klienta.
4. Podaj unikalną nazwę i opcjonalny opis. Kliknij „Utwórz grupę i dodaj klientów”. Mapa sprawdzi nazwę i skład po zapisie. W razie braku potwierdzenia sprawdź Klienci → Grupy przed ponowną próbą.
5. Grupę możesz wykorzystać później do powiadomień w LMS. Mapa nie wysyła wiadomości. Późniejsze zmiany GPS nie zmieniają składu grupy.

Wymagany jest dostęp do Geo Mapy, listy i karty komputerów oraz karty klienta i tworzenia grup klientów z przypisaniami (customerinfo, customergroupadd i customergroup). Przycisk działa w widoku sieci i GPON, w MapLibre i w trybie 2D. Serwer sprawdza uprawnienia, wykluczenia grup klientów oraz zgodność właściciela i GPS. W razie konfliktu anuluj zaznaczenie i odśwież mapę. Przy włączonym dzienniku LMS utworzenie grupy i przypisania są rejestrowane.

## Punkty i połączenia na mapie

Liczba w turkusowym kole oznacza liczbę punktów w grupie po zastosowaniu filtrów. Komputer i ONT o tym samym GPS liczą się osobno, gdy obie warstwy są włączone.

Kliknięcie linii lub wybór z listy „Połączenia” podświetla całą trasę żółtym obramowaniem. Środek zachowuje kolor medium i przerywany wzór dla radia. Kliknij tło mapy albo zamknij szczegóły, aby usunąć zaznaczenie.

## Przyłącza klientów

W widoku sieci włącz „Komputery klientów”. Opcja „Przyłącza klientów” domyślnie pokazuje cienkie linie od komputerów do urządzeń przypisanych w LMS przez pole netdev. Jeśli urządzenie dziedziczy GPS węzła, linia dochodzi do tego węzła. Wybór warstwy jest zapamiętywany. Obowiązują filtry rodzaju połączenia i statusu komputera.

Fiolet oznacza światłowód, niebieski kabel przewodowy, a pomarańczowa linia przerywana łącze radiowe. Kliknij linię, aby sprawdzić końce, odległość w linii prostej oraz przepustowość. Przyłącza są poglądowe i nie korzystają z edytora tras między urządzeniami. Brak przypisanego urządzenia, brak GPS jednego z końców albo identyczne współrzędne wykluczają rysowanie linii. W GeoJSON i KML przyłącza mają atrybut kind równy access.

## Automatyczne odświeżanie

W stopce wybierz odświeżanie co 30 sekund, 1 minutę (domyślnie), 5 lub 10 minut albo „Wyłączone”. Przeglądarka zapamiętuje wybór dla obu widoków. Odświeżanie jest wstrzymane w ukrytej karcie, podczas edycji mapy i przy zaznaczaniu obszaru.

W widoku sieci mapa pobiera statusy. W widoku GPON serwer sprawdza wersję pomiarów i przesyła pełny zestaw po kolejnym zapisie, również po odczycie pojedynczego ONT. Żeby od razu zobaczyć zmiany przypisań lub współrzędnych w LMS, kliknij „Odśwież”. Przycisk zawsze pobiera aktualny zestaw danych. Harmonogram odczytów SNMP ustalasz osobno w CRON.

## Edycja infrastruktury

W widoku sieci wybierz urządzenie lub węzeł na mapie, z wyszukiwarki albo z listy „Bez GPS”. Wybierz „Wyznacz GPS”, kliknij lokalizację i zatwierdź. Pozycja urządzenia dziedziczącego GPS jest edytowana przez kartę węzła. Sprawdź liczbę przypisanych urządzeń przed zapisem. Uzupełnienie brakujących GPS węzła również może zmienić ich pozycję na mapie. Własne współrzędne przypisanych urządzeń pozostają w bazie.

„+ Dodaj urządzenie” pozwala wskazać punkt i otworzyć standardowy formularz LMS w nowej karcie. Sprawdź wypełnienie pól GPS, uzupełnij dane i zapisz formularz. Wróć do mapy i odśwież dane.

Wybierz istniejącą linię lub otwórz „Połączenia” i wyszukaj urządzenie lub ID łącza. Oba końce muszą mieć GPS. „Narysuj trasę” lub „Edytuj trasę” włącza edycję na mapie.

- Kliknij czerwony odcinek, żeby wstawić punkt. Możesz też przeciągnąć odcinek, aby od razu utworzyć załamanie.
- Przeciągnij biały punkt lewym przyciskiem myszy. Wybrany punkt jest niebieski.
- Kliknij punkt prawym przyciskiem myszy, aby go usunąć. Możesz też zaznaczyć go lewym przyciskiem i użyć „Usuń punkt”.
- Ciemne końce są stałe i wynikają z GPS urządzeń. Przy nakładających się punktach przybliż mapę. Przeciągnięcie tła przesuwa widok.
- „Cofnij” przywraca do 50 ostatnich kroków przed zapisem. Limit wynosi 1000 punktów pośrednich. „Zapisz trasę” aktualizuje netlinkpoints w transakcji. „Anuluj” porzuca podgląd. Edytor nie tworzy ani nie usuwa połączeń logicznych.

Uprawnienia są sprawdzane przez LMS. Poza Geo Mapą potrzebny jest dostęp do netdevedit dla urządzeń, netnodeedit dla węzłów, netdevadd dla dodawania i netlinkpoints dla tras (uprawnienie edycji mapy). Przed wdrożeniem sprawdź przypisania tych praw, bo dotychczasowi użytkownicy z nimi od razu otrzymają odpowiednie funkcje.

„Historia zmian” otwiera dziennik LMS z filtrem modułu geomap. Wymaga phpui.logging i dostępu do archiveview. Zmiany GPS i tras zawierają wartości gps_before oraz gps_after w kolejności długość, szerokość. Dodanie urządzenia jest operacją modułu netdevadd. Wyłączony dziennik nie blokuje zapisu. Nie ma automatycznego przywracania z historii.

## Wyznacz GPS

Włącz warstwę komputerów klientów. Wybierz komputer na mapie, z wyszukiwarki lub listy Bez GPS. Kliknij „Wyznacz GPS” w szczegółach i wskaż punkt na mapie. Kolejne kliknięcia poprawiają pozycję. „Anuluj” zamyka podgląd bez zapisu. „Zapisz GPS” aktualizuje współrzędne, datę i autora modyfikacji komputera w LMS. Po odświeżeniu pozycja powiązanego ONT może się zmienić zgodnie z regułami GPON.

Przycisk wymaga uprawnień do edycji komputerów (nodeedit) oprócz uprawnień do ich wyświetlania. Serwer sprawdza dostęp do komputera i zgodność pierwotnych współrzędnych. Po konflikcie odśwież dane i sprawdź pozycję przed kolejną próbą.

## Raport przypisań przy integracji z Dasanem

Jeśli raport jest dostępny na Twoim koncie, wybierz GPON → Warstwy → Klienci · 2+ ONT i 2+ komputery. Raport wymaga dostępu do danych GPON we wtyczce Dasan, listy i kart komputerów oraz karty klienta. Raport obejmuje klientów z co najmniej dwoma różnymi ONT i co najmniej dwoma różnymi komputerami, także bez GPS i odczytów SNMP. Lista jest niezależna od kadru i filtrów mapy. Filtr „Tylko ONT bez Hostów” pozostawia końcówki z oboma pustymi polami i wszystkie komputery danego klienta.

Przy ustalaniu GPS pierwszeństwo mają Host 1 i Host 2 przypisane do klientów ONT. Różne pozycje obu Hostów wymagają weryfikacji. Jeśli przypisane komputery nie mają GPS, mapa może użyć pozycji urządzenia lub węzła. Przy pustych polach obowiązują reguły poniżej. Geo Mapa nie modyfikuje powiązań. Odnośnik edycji prowadzi do formularza Dasan. Pola Host są też używane w skryptach RADIUS i XML Provisioning.

W panelu Warstwy opcja „Grupuj punkty przy oddalaniu” jest domyślnie włączona. Przeglądarka pamięta wspólny wybór dla sieci i GPON. Kliknięcie turkusowej grupy przybliża mapę. Przy wyłączonym grupowaniu punkty o identycznych współrzędnych nakładają się. Kliknięcie pozwala wybrać obiekt z listy. Grupowanie nie zmienia eksportowanych danych.

## Narzędzia terenowe

- Warstwy → Podkład pozwala przełączyć OpenStreetMap na ortofotomapę Polski GUGiK. Przeglądarka pobiera kafle z mapy.geoportal.gov.pl (WMS StandardResolution, Raster, EPSG:3857). Przy ograniczeniach połączeń zewnętrznych sprawdź dostęp do tego hosta. Podobnie jak w OSM zewnętrzny serwer otrzymuje zapytania o oglądany obszar. Punkty sieci są rysowane lokalnie.
- Pomiar → klikaj kolejne punkty trasy. Cofnij usuwa ostatni punkt, Wyczyść zaczyna od nowa, Zakończ usuwa pomiar i przywraca wybieranie obiektów. Podana długość to suma przybliżonych odległości po powierzchni Ziemi. Nie uwzględnia przewyższeń, zwisów ani zapasu kabla. Kliknięcie istniejącego połączenia pokazuje długość według zapisanych punktów trasy.
- Karta obiektu z GPS pozwala skopiować współrzędne lub otworzyć nawigację. Kliknięcie nawigacji przekazuje współrzędne celu do Google Maps.
- GeoJSON i KML w panelu Warstwy obejmują wszystkie obiekty widocznych warstw po filtrach z całej sieci, również w grupach i poza kadrem. Pliki zawierają dane infrastruktury i mogą obejmować opisy oraz lokalizacje klientów. Brak GPS wyklucza obiekt z eksportu. Tymczasowe pomiary nie są eksportowane. CSV GPON nadal obejmuje tylko ONT w kadrze.

## Komputery i GPON

- W panelu Warstwy włącz „Komputery klientów”. Warstwa wymaga praw do listy i karty komputerów LMS. Wyświetla komputery z właścicielem, także w trybie GPON. W widoku sieci kolor odpowiada statusowi, w GPON komputery są fioletowe.
- Aby udostępnić użytkownikowi widok GPON, nadaj mu uprawnienie „Geo Mapa – odczyty GPON”. Eksport CSV obejmuje ONT z GPS widoczne w bieżącym kadrze po zastosowaniu filtrów.
- W trybie samodzielnym mapa ustala pozycję ONT na podstawie komputera wskazanego w pliku `geomap.json`. Użytkownik potrzebuje dostępu do listy i kart komputerów LMS.
- Przy integracji z Dasanem pozycja ONT pochodzi z komputerów klientów przypisanych w gpondasanonu2customers. Pierwszeństwo mają komputery podłączone do urządzenia ONT. Kilka identycznych par GPS oznacza jedną lokalizację. Różne pozycje w wybranej grupie trafiają do „Bez GPS”. Bez GPS komputera lub bez praw do komputerów używany jest GPS urządzenia ONT lub jego węzła. Źródło lokalizacji widać w szczegółach ONT. Geo Mapa nie zapisuje wyliczonej pozycji ONT w bazie.
- Stopka pokazuje czas ostatniej próby zbiorczej. Karta ONT pokazuje czas pomiaru danej końcówki. Liczniki wieku danych działają także przy wyłączonym automatycznym odświeżaniu.

Jeśli import lub inicjalizacja MapLibre zakończy się błędem, plugin pokaże powód i spróbuje otworzyć mapę 2D przez js/OpenLayers/OpenLayers.js z LMS. Tryb 2D grupuje punkty według siatki, więc skład grup może różnić się od MapLibre. Przy dużych sieciach wyłączenie grupowania może spowolnić mapę.

## Kolektor GPON

Funkcja opcjonalna. Obsługuje OLT zgodne z SLE-GPON-MIB Dasan. Wymaga PHP CLI z rozszerzeniami snmp i mbstring, dostępu do bazy LMS oraz prawa zapisu w katalogu cache LMS. Uruchamiaj na tym samym serwerze i jako ten sam użytkownik systemowy co PHP LMS. Użyj tego samego pliku lms.ini (domyślnie `/etc/lms/lms.ini`, inna ścieżka przez `--config=/ścieżka/lms.ini`).

Przed pierwszym uruchomieniem kolektora otwórz LMS z włączoną wtyczką Geo Mapa. LMS automatycznie utworzy tabelę odczytów.

Wybierz jeden z poniższych trybów przed pierwszym zapisem. Tabela `geomap_ont_readings` przechowuje jeden aktualny rekord na OLT i indeks port.ONT, czas Unix w `read_at` oraz pomiary w `payload` (JSON). Rekord z `olt_id = 0` zawiera tryb i podsumowanie. Zapis jest transakcyjny. Na MySQL/MariaDB używaj InnoDB. Brak statusów z OLT zachowuje poprzednie pomiary i ich daty. Nie ma historii pomiarów.

### Instalacja z tabelami Dasana

Kolektor czyta konfigurację SNMP z `gpondasanolts`. Dla lokalizacji potrzebne są również tabele ONT i powiązań Dasana. Wykonaj pierwszy odczyt.

```sh
php plugins/LMSGeoMapPlugin/bin/geomap-poll.php
```

Pierwsze pomiary pojawią się po udanym odczycie z OLT. Kolektor korzysta z blokady, która zapobiega równoczesnemu uruchomieniu kilku odczytów.

### Instalacja bez wtyczki Dasan

Dodaj OLT w osprzęcie LMS. Zapisz plik `/etc/lms/geomap.json` poza katalogiem WWW i repozytorium. Ogranicz jego odczyt do konta kolektora. Przykład dla SNMPv2c używa fikcyjnych danych.

```json
[
  {
    "device_id": 42,
    "snmp_host": "192.0.2.10",
    "snmp_version": 2,
    "snmp_community": "UZUPELNIJ",
    "nodes": {"ABCD01020304": 1234}
  }
]
```

`device_id` jest ID urządzenia w netdevices. W `nodes` przypisz numer seryjny ONT do ID komputera LMS z GPS. Bez powiązania ONT trafi na listę „Bez GPS”. Opcjonalne `ports` to tablica numerycznych indeksów portów do odczytu awaryjnego. Dla SNMPv3 ustaw `snmp_version` na 3 i podaj `snmp_username`, `snmp_sec_level` oraz odpowiednio `snmp_auth_protocol`, `snmp_password`, `snmp_privacy_protocol`, `snmp_privacy_passphrase`.

```sh
php plugins/LMSGeoMapPlugin/bin/geomap-poll.php --olts=/etc/lms/geomap.json
```

### Harmonogram

Przykład dla crontab użytkownika PHP, co pięć minut. Dostosuj ścieżki. W trybie samodzielnym dopisz `--olts=/etc/lms/geomap.json` również w cronie.

```cron
*/5 * * * * /usr/bin/php /var/www/html/plugins/LMSGeoMapPlugin/bin/geomap-poll.php
```

Kod wyjścia 0 oznacza powodzenie, 1 błąd konfiguracji lub zapisu, 2 niepełny odczyt OLT, 75 zajętą lub niedostępną blokadę. Po pierwszym odczycie odśwież sesję LMS i sprawdź czas pomiaru na karcie ONT.

## Instalacja

Od wersji 1.1.1 LMS przy pierwszym załadowaniu włączonej wtyczki po instalacji lub aktualizacji tworzy tabelę `geomap_ont_readings` i zapisuje wersję schematu w `dbinfo` pod kluczem `dbversion_LMSGeoMapPlugin`. Konto bazy LMS musi mieć wtedy prawo CREATE i możliwość zapisu w dbinfo. Wgraj również katalog `doc` z plikami `lms.mysql` i `lms.pgsql`. Istniejąca tabela i pomiary pozostają bez zmian. Harmonogram CRON konfiguruje się osobno.

### Pobieranie wtyczki

Aby zainstalować wtyczkę przez Git, wykonaj w katalogu głównym LMS poniższe polecenie.

```sh
git clone https://github.com/barakuda-gbn/LMSGeoMapPlugin.git plugins/LMSGeoMapPlugin
```

Możesz też pobrać ZIP z gałęzi `main` i rozpakować go do `plugins/LMSGeoMapPlugin`. Usuń końcówkę `-main` z nazwy katalogu. Sprawdź, czy plik główny znajduje się pod ścieżką `plugins/LMSGeoMapPlugin/LMSGeoMapPlugin.php`.

Gałąź `main` zawiera MapLibre GL JS 6.22.0 wraz z licencją w `vendor/package`. Instalacja nie wymaga npm. Przy kopiowaniu wtyczki na serwer zachowaj ten katalog.

### Aktualizacja przez Git

Jeśli wtyczkę zainstalowano przez `git clone`, wykonaj w katalogu głównym LMS poniższe polecenie.

```sh
git -C plugins/LMSGeoMapPlugin pull --ff-only origin main
```

Po aktualizacji odśwież Geo Mapę skrótem Ctrl+F5.

### Włączenie w LMS

1. Skopiuj kompletny katalog wtyczki na serwer LMS, jeśli przygotowujesz go lokalnie.
2. Na serwerze w katalogu głównym LMS (obok composer.json i index.php) wykonaj `composer dump-autoload --no-scripts --no-plugins`. LMS wykrywa wtyczki przez mapę klas Composera. Sprawdź wynik poleceniem `php -r 'require "vendor/autoload.php"; var_dump(class_exists("LMSGeoMapPlugin"));'` w powłoce Linux. Oczekiwany wynik to `bool(true)`. Odśwież listę wtyczek i włącz Geo Mapę.
3. Przyznaj uprawnienie „Geo Mapa – podgląd infrastruktury i adresów IP” tylko osobom uprawnionym do podglądu całej infrastruktury. Obejmuje ono także dane bez GPS. Dostęp do kart urządzeń i węzłów zależy od osobnych uprawnień LMS.
4. Odśwież sesję LMS. Otwórz Osprzęt sieciowy → Geo Mapa lub ?m=geomap.
5. Sprawdź konto z dostępem oraz konto bez dostępu, także dla ?m=geomap&data=network i ?m=geomap&data=status. Porównaj wybrany węzeł, urządzenie i trasę z kartami LMS.

Wyłączenie pluginu usuwa jego pozycję z menu. Dotychczasowa Mapa działa niezależnie.

## Działanie

- Mapa wczytuje całą infrastrukturę przy otwarciu oraz po kliknięciu „Odśwież”. Wbudowane grupowanie punktów działa w przeglądarce. Przy dużych instalacjach należy sprawdzić czas pobierania danych i zużycie pamięci.
- Status pochodzi z ostatniej aktywności w vnodes i ustawienia phpui.lastonline_limit. Odświeżanie mapy w przeglądarce nie uruchamia pingów ani odczytów SNMP.
- Pozycja urządzenia pochodzi z węzła, a w razie braku kompletnej pary współrzędnych z urządzenia. Linie wymagają GPS obu końców. Filtry połączeń działają niezależnie od filtrów punktów.
- Przeglądarka zapamiętuje położenie, skalę i filtry warstw w localStorage (lms.geo.view). Wyszukiwanie obejmuje całą sieć, a wybór wyniku włącza odpowiednie warstwy.
- MapLibre GL JS 6.22.0 z pakietu npm maplibre-gl, licencja w vendor/package/LICENSE.txt. Wymaga WebGL 2 i możliwości uruchamiania workerów. Biblioteka jest lokalna.
- Podkład pobierany z https://tile.openstreetmap.org przez przeglądarkę. Operator podkładu widzi adres IP oraz żądane kafle odpowiadające oglądanemu obszarowi. Przed większym wdrożeniem sprawdź zasady https://operations.osmfoundation.org/policies/tiles/ i rozważ własny serwer kafli.
