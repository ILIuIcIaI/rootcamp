<img src="build/icon.png" width="96" alt="">

# Rootcamp

[English](README.md) · **Deutsch**

<p align="center"><img src="docs/screenshot-de.png" width="800" alt="Rootcamp: links die Aufgabe, rechts das Terminal"></p>

**Linux von null an lernen – in einem echten Linux, ohne etwas auf Windows zu
installieren.**

Rootcamp ist ein Programm für Windows: links stehen kurze Erklärungen
und Aufgaben, rechts ist ein echtes Terminal mit einem echten Debian
GNU/Linux. Du tippst echte Befehle. Das Programm prüft nach jedem Befehl das
*Ergebnis* deiner Arbeit (Dateien, Rechte, Prozesse, Antworten) – jeder
richtige Weg zählt, nicht nur der aus der Musterlösung.

- **Echt statt simuliert:** Debian 13 aus dem offiziellen Cloud-Image läuft in
  einer virtuellen Maschine (QEMU). Was du lernst, gilt auf jedem Linux.
- **Portabel und sicher:** Die virtuelle Maschine liegt komplett im
  Programmordner. Es wird nichts installiert, es braucht keine
  Administratorrechte, und Linux hat keinen Zugriff auf deine Windows-Dateien.
  Zum Entfernen löschst du einfach den Ordner.
- **Für Einsteiger:** wenige neue Dinge pro Lektion, erst ein Beispiel, dann
  selbst machen; Tipps in Stufen, wenn du feststeckst; Wiederholungen in
  wachsenden Abständen.
- **Deutsch und Englisch**, umschaltbar im Menü. Beim ersten Start nimmt
  Rootcamp Deutsch, wenn Windows auf Deutsch eingestellt ist, sonst Englisch.
- Keine Punkte, keine Abzeichen, keine Werbung, kein Konto.

## Kurs

Der Kurs führt in 27 Modulen von den ersten Befehlen bis zu Diensten,
Netzwerk und Skripten (Plan, auf Englisch: [docs/CURRICULUM.md](docs/CURRICULUM.md)).
Fertig sind die Module 1 bis 15: erste Schritte, im Dateisystem bewegen,
Dateien ansehen, Hilfe finden, Dateien verwalten, Texte bearbeiten (nano und
vim), Umleitungen und Pipes, Textwerkzeuge, wie die Shell eine Befehlszeile
liest, grep und reguläre Ausdrücke, Dateien finden, Variablen und
Shell-Umgebung, Benutzer, Gruppen und sudo, Rechte und Besitz, Links und
Inodes.

## Voraussetzungen

- Windows 10 oder 11 (64 Bit)
- 4 GB Arbeitsspeicher (Linux bekommt davon 1 GB)
- etwa 2 GB freier Speicherplatz
- keine Internetverbindung: Debian (das offizielle Cloud-Image, rund 330 MB)
  und die zusätzlichen Pakete sind im Programm enthalten
- empfohlen: das Windows-Feature *Windows-Hypervisor-Plattform*. Dann ist
  Linux nach wenigen Sekunden bereit. Ohne das Feature läuft alles auch, nur
  langsamer (Software-Emulation). Das Programm ändert keine
  Windows-Einstellungen. Einschalten kannst du es selbst: Start →
  „Windows-Features aktivieren oder deaktivieren“ → Haken bei
  *Windows-Hypervisor-Plattform* → Neustart (dafür braucht es
  Administratorrechte).

## Herunterladen und starten

1. Unter [Releases](https://github.com/ILIuIcIaI/rootcamp/releases/latest) die
   Datei `Rootcamp-<Version>-win-x64-portable.zip` herunterladen (rund 520 MB).
2. Die ZIP-Datei entpacken (Rechtsklick → *Alle extrahieren …*), zum Beispiel
   nach `C:\Rootcamp`. Besser nicht in einen Ordner, den OneDrive
   synchronisiert: Die virtuelle Festplatte ändert sich ständig und würde
   dauernd hochgeladen.
3. Im entpackten Ordner `Rootcamp.exe` starten. Weil das Programm nicht
   signiert ist, zeigt Windows beim ersten Mal vielleicht „Der Computer wurde
   durch Windows geschützt“: *Weitere Informationen* → *Trotzdem ausführen*.
4. Beim ersten Start wählst du einen Benutzernamen und ein Passwort für dein
   Linux. Danach richtet das Programm Linux ein: mit der
   Windows-Hypervisor-Plattform in etwa einer halben Minute, ohne sie in
   einigen Minuten.

Dein Linux und dein Fortschritt liegen im Ordner `data` neben dem Programm.
Darf das Programm dort nicht schreiben (etwa unter `C:\Programme`), nimmt es
`%LOCALAPPDATA%\Rootcamp`. Zum Entfernen löschst du den Programmordner
(und gegebenenfalls diesen Ordner).

## Entwicklung und Lizenz

Wie man Rootcamp baut und testet, steht auf Englisch in der
[README](README.md#development). Rootcamp steht unter der
[MIT-Lizenz](LICENSE); die Software von Dritten im Programm (QEMU, Debian
GNU/Linux, Electron, xterm.js, yaml) und ihre Lizenzen nennt die
[README](README.md#license).

<p align="center"><img src="docs/emma.svg" alt="Rest in peace, Emma · 18.12.2026"></p>
