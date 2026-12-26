# SSUB — Студия и CEP-плагин субтитров для Adobe After Effects

![Version](https://img.shields.io/badge/version-1.5.1-2680eb)
![After Effects](https://img.shields.io/badge/After%20Effects-2020--2026%2B-9999ff)
![License](https://img.shields.io/badge/license-MIT-4ade80)
![Made with AI](https://img.shields.io/badge/made%20with-AI-f59e0b)

> **🤖 Сделано с помощью ИИ / Built with AI:** этот проект (интерфейс панели, ExtendScript-ядро для After Effects, веб-студия экспорта, скрипт автоустановки и документация) полностью создан с помощью искусственного интеллекта.

**SSUB** — это веб-студия и генератор CEP-расширения для **Adobe After Effects** в стиле Saer Panel (Оформление 2.0) со встроенным локальным распознаванием речи через **faster-whisper**, живым предпросмотром анимации, гибкой настройкой позиции и привязкой субтитров к трекингу персонажа.

---

## ✨ Возможности

- **Автономный локальный Whisper прямо в плагине** — при первом запуске панель сама скачивает portable Python, `faster-whisper` и модель (без ручной установки зависимостей).
- **Поддержка нескольких слоёв (нарезка)** — транскрибирует один исходник один раз и автоматически раскладывает субтитры по нужным фрагментам на таймлайне.
- **Слов в одном слое (`1–6`)** — быстрый выбор прямо на вкладках «Авто» и «Слои» с мгновенной переразбивкой уже готовых субтитров без повторного распознавания.
- **Скорость анимации (`0.5×` – `2×`)** — синхронизирована между предпросмотром пресетов, вкладкой «Тест» и финальными ключами в After Effects.
- **Позиция и читаемость субтитров** — по умолчанию снизу (`50%, 82%`), интерактивное перетаскивание на сцене `16:9` / `9:16`, сетка `3×3`, кнопка **«Из AE»**, тень, обводка и авто-подложка (`sourceRectAtTime`).
- **Привязка к трекингу (персонажу)** — подключение субтитров (вместе с плашкой и маской) к результатам **3D Camera Tracker**, **Mocha AE**, **Lockdown** или любому **Null**-слою.
- **Режимы анимации** — `Простая` (как в пресете, без ухода вбок), `Только плавный Fade` и `Полная кинетика`.
- **Вкладка «Тест» (Beta)** — настройка входа/выхода, всех слайдеров анимации, 3D/маски/Overshoot и интерактивной кривой Bezier с автоповтором предпросмотра при любом изменении.
- **Субтитры сразу на активном таймлайне** — создаются стык в стык без пробелов (опционально) с сохранением истории версий (`version.json` и `CHANGELOG.md`).

---

## ⚡ Быстрая установка (Windows)

1. Скачайте свежий архив **`SSUB_v1.5.1.zip`** из раздела **Releases** (или соберите его кнопкой **«Экспорт»** в веб-студии).
2. Распакуйте архив в любую папку.
3. Запустите **`install_ssub.bat`** (скрипт сам запросит права администратора):
   - выбери **`1`** — установить или обновить плагин (`com_ssub_cep`) и автоматически включить `PlayerDebugMode` для After Effects (`CSXS.9`–`CSXS.15`);
   - выбери **`2`** — удалить плагин (кэш моделей Whisper в `%APPDATA%\KineticTypeCEP\engine` не удаляется);
   - выбери **`3`** — только включить `PlayerDebugMode`.
4. Перезапустите After Effects и откройте **`Window → Extensions → SSUB`**.

> **Важно:** установщик автоматически определяет папку `com_ssub_cep` рядом с собой. Если запускаете `install_ssub.bat` отдельно, положите его рядом с распакованной папкой `com_ssub_cep`.

---

## 🛠 Ручная установка

### Windows
1. Скопируйте папку `com_ssub_cep` в:
   ```text
   C:\Program Files (x86)\Common Files\Adobe\CEP\extensions\com_ssub_cep
   ```
2. Включите `PlayerDebugMode` в командной строке (CMD):
   ```cmd
   reg add HKCU\Software\Adobe\CSXS.10 /t REG_SZ /v PlayerDebugMode /d 1 /f
   reg add HKCU\Software\Adobe\CSXS.11 /t REG_SZ /v PlayerDebugMode /d 1 /f
   reg add HKCU\Software\Adobe\CSXS.12 /t REG_SZ /v PlayerDebugMode /d 1 /f
   reg add HKCU\Software\Adobe\CSXS.13 /t REG_SZ /v PlayerDebugMode /d 1 /f
   reg add HKCU\Software\Adobe\CSXS.14 /t REG_SZ /v PlayerDebugMode /d 1 /f
   ```

### macOS
1. Скопируйте папку `com_ssub_cep` в:
   ```text
   /Library/Application Support/Adobe/CEP/extensions/com_ssub_cep
   ```
2. Включите `PlayerDebugMode` в Terminal:
   ```bash
   defaults write com.adobe.CSXS.10 PlayerDebugMode 1
   defaults write com.adobe.CSXS.11 PlayerDebugMode 1
   defaults write com.adobe.CSXS.12 PlayerDebugMode 1
   defaults write com.adobe.CSXS.13 PlayerDebugMode 1
   defaults write com.adobe.CSXS.14 PlayerDebugMode 1
   ```

---

## 🎙 Первый запуск Whisper

1. Откройте вкладку **«Авто»** в панели SSUB.
2. При первом запуске нажмите **«Скачать движок»** (или сразу **«Распознать и создать субтитры»**).
   - **Windows:** `%APPDATA%\KineticTypeCEP\engine`
   - **macOS:** `~/Library/Application Support/KineticTypeCEP/engine`
3. Также поддерживаются сторонний **HTTP-сервер Whisper** и импорт `.SRT`, `.VTT`, `.ASS`, `.JSON`.

---

## 💻 Разработка веб-студии

```bash
npm install
npm run dev
npm run build
```

После внесения правок откройте студию, нажмите **«Экспорт»** и скачайте готовый архив `SSUB_v*.zip` — внутри уже будут `install_ssub.bat`, `README.md`, `LICENSE`, `version.json`, `CHANGELOG.md` и папка `com_ssub_cep`.

---

## 📄 Лицензия

Проект распространяется по лицензии **[MIT License](LICENSE)**.

**Примечание:** проект создан с помощью ИИ и предоставляется «как есть» (AS IS).
