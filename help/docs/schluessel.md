# Schlüssel und Entsperren

*[English](en/keys.md)*

## Was ist mein Schlüssel?

Jedes Konto hat einen eigenen Schlüssel. Er gehört nur dir. Mit ihm öffnet GeTu.club die verschlüsselten Daten deines Vereins und schützt, was du neu einträgst. Du musst ihn nie selbst eingeben oder abspeichern: Er wird aus deinem Login-Passwort geöffnet.

## Warum ist er gesperrt?

Die Web-App behält den geöffneten Schlüssel nur im Arbeitsspeicher des Browser-Tabs. Beim Anmelden wird er geöffnet. Lädst du die Seite neu oder öffnest du einen neuen Tab, ist er wieder gesperrt.

Das ist normal und kein Fehler. Im Moment kannst du mit gesperrtem Schlüssel weiterarbeiten: Lesen geht, weil der Server die Daten noch zusätzlich im Klartext hält. **Neue Einträge und Änderungen werden aber ohne Verschlüsselung gespeichert, solange der Schlüssel gesperrt ist.** Entsperre ihn darum, bevor du Daten einträgst. Das ändert sich, sobald die Daten ganz verschlüsselt sind; dann musst du den Schlüssel zum Arbeiten entsperren.

Was ohne Verschlüsselung gespeichert wurde, bleibt nicht so: Ein Admin verschlüsselt es später unter «Admin», «Schlüssel» mit «Jetzt verschlüsseln». Bis dahin liegt der Eintrag im Klartext auf dem Server.

## Entsperren

Tippe im Hinweis auf «Mit Passwort entsperren» und gib dein Login-Passwort ein. Das ist dasselbe Passwort, mit dem du dich anmeldest. Alternativ meldest du dich neu an: Das öffnet den Schlüssel ebenfalls. Der Hinweis erscheint für alle Mitglieder, solange der Schlüssel gesperrt ist.

## Passwort vergessen (Wiederherstellungsblatt)

Wenn du dein Passwort per E-Mail-Link neu setzt, kannst du dich anmelden, der Schlüssel bleibt aber gesperrt. Dann brauchst du dein **Wiederherstellungsblatt**: Das ist der Ausdruck mit den Zeichengruppen und dem QR-Code, den die App dir bei der Einrichtung einmal gezeigt hat. Wähle «Mit dem Blatt entsperren» und tippe die Zeichen ab. Gross- und Kleinschreibung, Leerzeichen und Striche spielen keine Rolle.

Hast du das Blatt nicht mehr, bekommst du mit «Ich habe das Blatt nicht mehr» einen neuen Schlüssel. Ein Admin deines Vereins muss dir danach die Vereinsschlüssel neu freigeben.

Bewahre das Blatt ausgedruckt an einem sicheren Ort auf. Wer es hat, kann deinen Schlüssel öffnen.

## Vereinsschlüssel und Wiederherstellungsblatt des Vereins (Admins)

Ein Verein hat eigene Schlüssel für seine Bereiche, zum Beispiel für die Personendaten. Admins verwalten sie unter «Admin» und «Schlüssel»; dafür muss dein eigener Schlüssel offen sein.

Das **Wiederherstellungsblatt des Vereins** öffnet alle Daten des Vereins, wenn alle Admins ihre Schlüssel verlieren. Es wird einmal angezeigt, wenn der Verein eingerichtet ist. Druckt es aus und bewahrt es getrennt vom Computer auf, am besten bei einer Person, der der Vorstand vertraut. Schaltet der Verein die **Treuhand** ein, legt er den Wiederherstellungsschlüssel verschlüsselt bei der Plattform ab; dann kann die Plattform damit alle Vereinsdaten öffnen. Ohne Treuhand, ohne Blatt und ohne Admin-Schlüssel gehen die verschlüsselten Daten des Vereins verloren; die Struktur bleibt.

## Kann ich den Schlüssel ändern?

Nicht direkt. Der Schlüssel ist mit deinem Passwort verbunden und lässt sich nicht getrennt davon einstellen. Setzt du das Passwort per E-Mail-Link zurück, brauchst du danach dein Wiederherstellungsblatt (siehe oben). Eine eigene Einstellung zum Ändern des Schlüssels gibt es nicht.
