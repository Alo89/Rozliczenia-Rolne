# Rozliczenia Rolne

Aplikacja Android (od Androida 8) do prowadzenia lokalnego rejestru przychodów, wydatków i faktur. Odczyt zdjęć faktur działa na urządzeniu. Podsumowania korzystają z daty dokumentu i kwot brutto w PLN. Raport Word obejmuje faktury zaznaczone przed eksportem.

## Budowanie

Wymagane są JDK 17, Gradle 8.9, Android SDK 35 i Build Tools 35.0.0.

```sh
node --check app/src/main/assets/model.js
node --check app/src/main/assets/app.js
node --test tests/*.test.js
gradle assembleRelease lintRelease
```

## Wydania Android

GitHub Actions sprawdza kod i buduje APK wydania. Podpisz APK stałym kluczem wydawniczym Rozliczeń Rolnych. Aby podpisać podczas budowania, ustaw `SIGN_STORE`, `SIGN_STORE_PASSWORD`, `SIGN_ALIAS` i `SIGN_KEY_PASSWORD`. Klucz i hasła przechowuj poza repozytorium.

Opublikuj podpisany plik pod nazwą `Rozliczenia-Rolne-X.Y.Z.apk` w stabilnym wydaniu GitHub Releases oznaczonym tagiem `vX.Y.Z`. Wersja w tagu i w APK musi być taka sama. Przy kolejnym wydaniu zwiększ `versionName` oraz `versionCode` i użyj tego samego klucza. Aplikacja sprawdza aktualizacje przy uruchomieniu oraz na żądanie z ustawień.
