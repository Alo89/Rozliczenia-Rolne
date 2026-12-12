# Rozliczenia Rolne

Aplikacja Android (od Androida 8) do prowadzenia lokalnego rejestru przychodów, wydatków i faktur. Zdjęcia faktur są przechowywane lokalnie, a dane faktur wpisuje się ręcznie. Podsumowania korzystają z daty dokumentu i kwot brutto w PLN. Raport Word obejmuje faktury zaznaczone przed eksportem.

## Budowanie

Wymagane są JDK 17, Gradle 8.9, Android SDK 35 i Build Tools 35.0.0.

```sh
node --check app/src/main/assets/model.js
node --check app/src/main/assets/app.js
node --test tests/*.test.js
gradle assembleRelease lintRelease
```

## Wydania Android

GitHub Actions sprawdza kod i buduje APK. Aby opublikować aktualizację, zwiększ `versionName` oraz `versionCode` i wypchnij tag `vX.Y.Z` odpowiadający wersji. Workflow podpisuje APK kluczem z sekretu repozytorium `ROLNE_SIGNING_BUNDLE`, sprawdza zgodność podpisu z pierwszym wydaniem i publikuje plik `Rozliczenia-Rolne-X.Y.Z.apk` w GitHub Releases.

Sekret zawiera JSON z polami `keystore_base64`, `password` i `alias` (wartość `rozliczenia-rolne`). Zachowaj kopię klucza i hasła poza repozytorium. Aplikacja sprawdza aktualizacje przy uruchomieniu oraz na żądanie z ustawień.
