# Schlüssel und Entsperren

*[English](en/keys.md)*

Hier steht, wozu die Schlüssel da sind und was du tun musst. Der erste Teil ist für alle, der zweite für Admins. Wie die Technik funktioniert, steht unter [Verschlüsselung](verschluesselung.md).

## Mein Schlüssel {#eigener-schluessel}

Dein Schlüssel öffnet die verschlüsselten Daten deines Vereins und verschlüsselt, was du neu einträgst. Er gehört nur dir. Du brauchst ihn, damit nur berechtigte Mitglieder diese Daten lesen können.

Du musst nichts abtippen oder speichern: Dein Login-Passwort öffnet den Schlüssel. Eine Einstellung, um ihn zu ändern, gibt es nicht.

!!! note "Stand heute"
    Der Server (der Computer, auf dem GeTu.club läuft) hält die meisten Daten noch zusätzlich im Klartext, also für uns lesbar, bis die Umstellung fertig ist. Mehr dazu: [Verschlüsselung](verschluesselung.md).

## Passwort ändern {#passwort-aendern}

Das geht im Browser und in den Telefon-Apps.

1. Öffne «Optionen» (am Telefon unter «Mehr»). Im Browser am Telefon tippst du danach auf «Mein Konto».
2. Tippe im Browser bei «Passwort» auf «Ändern», in der App auf «Passwort ändern».
3. Gib dein altes Passwort ein und zweimal das neue.
4. Tippe auf «Passwort ändern».

Dein Schlüssel und deine Daten bleiben gleich, ab jetzt öffnet das neue Passwort den Schlüssel. Auch dein [Wiederherstellungsblatt](#wiederherstellungsblatt) bleibt gültig. Auf deinen anderen Geräten wirst du abgemeldet. Auf Android schaltet sich dabei [«Mit diesem Gerät entsperren»](#geraet-entsperren) aus. Du kannst es wieder einschalten.

Hast du dein altes Passwort vergessen, nimm den Weg über [«Passwort vergessen?»](anmelden.md). Dafür brauchst du dein Wiederherstellungsblatt.

## Entsperren {#entsperren}

Entsperren heisst: Du öffnest deinen Schlüssel mit deinem Passwort. Das ist nötig, weil die Web-App den offenen Schlüssel nur im aktuellen Tab behält. Nach dem Neuladen oder in einem neuen Tab ist er wieder gesperrt. Das ist normal.

1. Tippe oben in der Zeile «Dein Schlüssel ist gesperrt. …» auf «Entsperren».
2. Gib dein Login-Passwort ein und tippe auf «Entsperren».

Mit «✕» blendest du die Zeile in diesem Tab aus. Neu anmelden geht auch. Unter «Wettkämpfe» und auf der Seite «Schlüssel» gibst du das Passwort direkt auf der Seite ein.

**Ohne Entsperren:** Du kannst vieles weiterhin lesen, aber keine Wettkämpfe.

### Beim Speichern {#beim-speichern}

Hat dein Verein Vereinsschlüssel und ist dein Schlüssel gesperrt? Dann fragt die App beim Speichern nach dem Entsperren, sobald etwas verschlüsselt werden muss. Das gilt zum Beispiel für Namen, Hinweise und Anwesenheiten.

1. Im Browser erscheint «Entsperren und speichern», in den Telefon-Apps «Entsperre deinen Schlüssel, dann wird gespeichert. Deine Eingaben bleiben erhalten.»
2. Gib dein Passwort ein und tippe im Browser auf «Entsperren und speichern», in der App auf «Entsperren». Danach wird von selbst gespeichert.

Schliesst du das Fenster, wird nichts gespeichert. Deine Eingaben stehen noch da.

Hat dich noch kein Admin [freigegeben](#freigabe), kannst du nichts speichern, was verschlüsselt werden muss. Eine Ausnahme ist die Anwesenheit: Sie wird dann **ohne Verschlüsselung** gespeichert, bis ein Admin sie [nachträglich verschlüsselt](#daten-verschluesseln).

### In den Telefon-Apps {#telefon-apps}

Nach einem Neustart zeigt die App vielleicht zuerst nur den Bildschirm «Entsperren». Du kommst erst weiter, wenn dein Schlüssel offen ist.

- **Passwort:** Gib dein Login-Passwort ein.
- **«Mit diesem Gerät entsperren»:** Du öffnest den Schlüssel mit Fingerabdruck, Gesicht oder dem Code des Geräts. Siehe [unten](#geraet-entsperren).
- **«Mit Wiederherstellungsblatt entsperren»:** Das brauchst du, wenn du dein Passwort neu gesetzt hast.

Hast du das Passwort neu gesetzt und das Blatt nicht mehr? Öffne GeTu.club im Browser und wähle dort [«Ich habe das Blatt nicht mehr»](#wiederherstellungsblatt).

### Mit diesem Gerät entsperren {#geraet-entsperren}

Dafür braucht dein Telefon eine Bildschirmsperre.

- **Android (ab Version 11):** Nach dem Entsperren mit dem Passwort fragt die App «Mit diesem Gerät entsperren?». Tippe auf «Einschalten». Unter «Mehr», «Optionen» schaltest du «Mit diesem Gerät entsperren» später ein oder aus.
- **iPhone und iPad:** Die App richtet es selbst ein, wenn du deinen Schlüssel mit dem Passwort öffnest.

Meldest du dich in der App ab, ist es wieder weg. Wer den Code deines Telefons kennt, kann damit auch deinen Schlüssel öffnen.

## Altes Passwort {#altes-passwort}

Dein Passwort stammt aus der Zeit vor der Verschlüsselung. Damit lässt sich kein Schlüssel einrichten. Wenn der Server E-Mails verschicken kann, schickt dir die App eine mit einem Link, über den du ein neues Passwort setzt. Sonst sagt sie dir, dass ein Admin dir den Link geben muss.

1. Öffne den Link in der E-Mail. Schau auch im Spam-Ordner nach.
2. Setze ein neues Passwort und tippe auf «Passwort setzen und anmelden». Die App richtet jetzt deinen Schlüssel ein.
3. Drucke dein [Wiederherstellungsblatt](#wiederherstellungsblatt) aus. Es wird nur einmal angezeigt.
4. Warte, bis ein Admin dich [freigibt](#freigabe).

Kommt keine E-Mail? Bitte einen Admin, dir unter «Personen und Logins» mit «Passwort zurücksetzen» einen Link zu geben.

**Ohne neues Passwort** hast du keinen Schlüssel. Du kannst keine Wettkämpfe öffnen. Hat dein Verein Vereinsschlüssel, kannst du auch nichts speichern, was verschlüsselt werden muss, ausser der Anwesenheit.

## Mein Wiederherstellungsblatt {#wiederherstellungsblatt}

Das Blatt ist dein Ersatzschlüssel. Du brauchst es, wenn du dein Passwort vergisst: Ein neues Passwort bringt dich zwar wieder in die App, öffnet aber deinen alten Schlüssel nicht.

Die App zeigt das Blatt einmal, wenn dein Schlüssel eingerichtet wird. Drucke es aus und bewahre es sicher auf. Kein Drucker? Speichere es als PDF oder schreib die Zeichen ab. Wer es hat, kann deinen Schlüssel öffnen.

Tippe erst auf «Ich habe das Blatt gesichert», wenn du es wirklich hast. Schliesst du die App oder den Tab vorher, gilt dieses Blatt bald nicht mehr: Beim nächsten Entsperren auf demselben Gerät bekommst du ein neues. Wirf das alte dann weg.

**Passwort vergessen?**

1. Setze ein neues Passwort über [«Passwort vergessen?»](anmelden.md).
2. Tippe auf «Mit dem Blatt entsperren».
3. Tippe alle Zeichen ab. Gross- und Kleinschreibung, Leerzeichen und Striche spielen keine Rolle. Hast du die Seite inzwischen neu geladen, gib auch dein neues Passwort ein.

**Blatt verloren?** Solange du dein Passwort kennst, funktioniert alles weiter. Hast du auch das Passwort neu gesetzt, wähle «Ich habe das Blatt nicht mehr». Du bekommst einen neuen Schlüssel und ein neues Blatt. Danach muss dich ein Admin neu [freigeben](#freigabe). Bist du selbst Admin, geht es auch mit dem [Vereinsblatt](#vereinsblatt-benutzen).

Ein neues eigenes Blatt erstellst du im Browser unter «Optionen», «Mein Konto». Tippe bei «Wiederherstellungsblatt» auf «Neues Blatt erstellen». Steht dort «Zum Anzeigen entsperren», entsperre zuerst deinen Schlüssel. Das alte Blatt ist danach wertlos.

## Vereinsschlüssel {#vereinsschluessel}

Der Vereinsschlüssel ist der gemeinsame Schlüssel zu den Daten deines Vereins. Ihr braucht ihn, damit alle Berechtigten dieselben Daten lesen können, ohne dass der Server sie lesen können muss.

Es gibt je einen Schlüssel für die Texte des Vereins, für die Personen und für J+S. Jedes Mitglied bekommt nur die Schlüssel, die zu seiner Rolle gehören.

Der Server kann die Schlüssel nicht selbst verteilen, denn er kennt sie nicht. Darum gibt ein Admin jedes Mitglied einmal [frei](#freigabe).

**Ohne Vereinsschlüssel** kann der Verein nichts verschlüsseln, und Wettkämpfe funktionieren nicht. So richtest du sie ein: [Verein und Schlüssel](admin-verein.md#vereinsschluessel-einrichten).

---

Ab hier geht es um die Seite «Optionen», «Schlüssel». Sie ist nur für Admins. Dein eigener Schlüssel muss offen sein.

Zuoberst steht, was zu tun ist, zum Beispiel «2 Dinge zu tun». Das Wichtigste kommt zuerst. Die gleiche Zahl steht im Menü neben «Schlüssel», solange dein Schlüssel offen ist. Steht dort «Alles in Ordnung», musst du nichts tun.

## Personen freigeben {#freigabe}

Mit der Freigabe gibst du jemandem die Vereinsschlüssel, die zu seiner Rolle gehören. Das macht ein Mensch und nicht der Server, damit niemand unbemerkt einen fremden Schlüssel einschleusen kann.

Unter den Dingen zu tun stehen Personen mit neuem Schlüssel, mit geänderter Rolle oder solche, die nicht mehr im Verein sind.

1. Prüfe Name und Rolle.
2. Vergleiche bei Admins und J+S-Coaches persönlich die Prüfsumme. Das ist eine kurze Zeichenfolge, die bei euch beiden gleich sein muss. Bei dir steht «Prüfsumme des Schlüssels». Die Person öffnet GeTu.club im Browser und findet unter «Optionen», «Mein Konto» die Zeile «Prüfsumme». Ihr Schlüssel muss dafür offen sein. In den Telefon-Apps steht die Prüfsumme noch nicht.
3. Vergleicht unter Admins auch die Prüfsumme der Mitgliederliste, die unter «Wer hat einen Schlüssel?» steht.
4. Stimmt alles, klicke auf «Freigeben». Steht bei einer Person «Ist kein Mitglied mehr», klicke auf «Entfernen».

Stimmt eine Prüfsumme nicht, gib die Person nicht frei und melde es der Plattform über [«Feedback»](feedback.md).

**Ohne Freigabe** kann die Person verschlüsselte Daten nicht lesen. Statt der Namen steht bei ihr «(nicht lesbar)», und sie sieht keine Wettkämpfe. Ihre Anwesenheiten werden ohne Verschlüsselung gespeichert. Bei anderem, das verschlüsselt werden muss, steht «Ein Admin muss dich noch freigeben. Bis dahin kannst du das nicht speichern.» Es ist nichts verloren: Nach der Freigabe sieht sie alles.

**Was die Seite sonst noch zeigt:**

- «Wer hat einen Schlüssel?»: Hier siehst du pro Person Rolle, Prüfsumme und Stand. «Freigegeben» heisst, sie hat ihre Schlüssel. «Wartet» heisst, du musst sie noch freigeben. Bei «Noch kein Schlüssel» und «Noch nie angemeldet» kannst du noch nichts freigeben.
- «Mitgliederliste geprüft»: Die App hat die Liste geprüft, in der steht, wer welche Schlüssel haben darf.
- Dein eigener Name mit «Rollen haben sich geändert»: Stimmen die Rollen, darfst du dich selbst freigeben.

## Zwei Admins mit Schlüssel {#zwei-admins}

Ein Verein braucht mindestens zwei Admins mit Schlüssel. Verliert einer seinen Schlüssel, kann der andere ihn neu freigeben. Das ist die beste Reserve: Ihr braucht dann das [Vereinsblatt](#vereinsblatt) nicht. Mit nur einem Admin hinge alles an einer Person.

1. Gib einer zweiten Person die [Rolle Admin](admin-personen.md#rollen).
2. Sie meldet sich an und sichert ihr Wiederherstellungsblatt.
3. [Gib sie frei](#freigabe).

**Mit nur einem Admin** verschlüsselt die App keine Personendaten und keine J+S-Angaben. Auch Wettkämpfe funktionieren nicht.

## Neue Schlüssel erstellen {#neue-schluessel}

Verlässt jemand den Verein, kennt diese Person den alten Vereinsschlüssel noch. Neue Schlüssel sorgen dafür, dass sie damit nichts lesen kann, was ihr danach verschlüsselt. Dasselbe gilt, wenn jemand eine Rolle verliert oder ein [Supportzugriff](admin-verein.md#supportzugriff) endet.

1. Gib zuerst alle [frei](#freigabe), die warten, und klicke bei «Ist kein Mitglied mehr» auf «Entfernen». Die App erstellt dabei meist gleich die neuen Schlüssel.
2. Steht «Neue Schlüssel erstellen» danach noch da, klicke darauf.
3. Steht dort noch «… Einträge verschlüsseln», klicke auf [«Jetzt verschlüsseln»](#daten-verschluesseln).

**Ohne neue Schlüssel** passt der alte Schlüssel auch auf neue Daten. Was die Person früher gesehen hat, können auch neue Schlüssel nicht zurückholen. War die Person Admin, drucke auch ein [neues Vereinsblatt](#neues-vereinsblatt). Nur das Login zu sperren, erstellt keine neuen Schlüssel.

## Älterer Schlüssel {#aelterer-schluessel}

Dieses Gerät kennt schon einen neueren Vereinsschlüssel, als der Server jetzt anbietet. Die App hält dann an, damit du nichts mit einem veralteten Schlüssel speicherst, den vielleicht ein ehemaliges Mitglied noch hat. Das kann nach dem Einspielen einer Sicherung vorkommen.

1. Frag die anderen Admins, ob sie davon wissen. Weiss niemand etwas, melde es der Plattform über [«Feedback»](feedback.md).
2. Klicke auf «Schlüssel erneuern».

**Bis dahin** kannst du auf diesem Gerät lesen, aber nichts Verschlüsseltes speichern.

## Fehlende Schlüssel {#fehlende-schluessel}

Das [Blatt des Vereins](#vereinsblatt) passt noch nicht zu allen Vereinsschlüsseln. Es soll im Notfall alles öffnen, darum muss die App den Rest nachtragen.

Klicke bei «Fehlende Schlüssel eintragen» auf «Fertigstellen». Das Blatt bleibt dasselbe.

**Sonst** öffnet das Blatt im Notfall vielleicht nur einen Teil der Daten.

## Wiederherstellungsblatt des Vereins {#vereinsblatt}

Dieses Blatt, kurz Vereinsblatt, ist der Notfallschlüssel des ganzen Vereins. Damit bekommt ein Admin nach einem verlorenen Passwort die Vereinsschlüssel zurück, auch wenn kein anderer Admin helfen kann. Es ist nicht dasselbe wie dein eigenes Blatt.

Es wird einmal angezeigt, wenn du die Vereinsschlüssel einrichtest. Drucke es aus und bewahre es getrennt vom Computer auf, am besten bei einer Person, der der Vorstand vertraut. Wer es hat, kann alle Daten des Vereins öffnen.

**Die beste Reserve** ist trotzdem ein [zweiter Admin mit Schlüssel](#zwei-admins). Er kann dich auch ohne Blatt wieder freigeben.

### Vereinsschlüssel zurückholen {#vereinsblatt-benutzen}

Das geht nur in der Web-App. Du musst Admin sein und als Admin in der Mitgliederliste stehen.

1. Setze ein neues Passwort über [«Passwort vergessen?»](anmelden.md) und melde dich an.
2. Tippe auf «Mit dem Blatt entsperren». Hast du dein eigenes Blatt noch, gib es ein. Dann ist alles wieder offen, und du bist fertig.
3. Sonst wähle «Ich habe das Blatt nicht mehr». Du bekommst einen neuen Schlüssel und ein neues eigenes Blatt. Drucke es aus.
4. Öffne «Optionen», «Schlüssel» und klicke unter «Notfall» auf «Schlüssel verloren? Mit dem Vereinsblatt zurückholen». Gib das Vereinsblatt ein und klicke auf «Öffnen».
5. Gib danach alle [frei](#freigabe), die warten.

Das Vereinsblatt bleibt gültig. Im [Protokoll](admin-verein.md#protokoll) sehen die anderen Admins, dass es benutzt wurde.

Meldet die App, das Blatt sei «von der alten Art»? Dann kann es deinen neuen Schlüssel nicht freigeben. Lass dich von einem anderen Admin freigeben.

### Neues Vereinsblatt drucken {#neues-vereinsblatt}

Drucke ein neues Blatt, wenn:

- euer Blatt veraltet ist. Unter den Dingen zu tun steht dann «Neues Vereinsblatt drucken».
- ein Admin geht, der das Blatt haben könnte.
- das Blatt verloren ging. Nochmals anzeigen lässt es sich nicht.

So geht es:

1. Ist euer Blatt veraltet, warte, bis alle Admins und alle anderen Mitglieder die neuste Version der Telefon-App haben. Ältere Versionen melden nach dem Wechsel, die Mitgliederliste sei ungültig, und öffnen keine Vereinsschlüssel. Aktualisieren behebt das.
2. Öffne «Optionen», «Schlüssel». Deine Vereinsschlüssel müssen offen sein.
3. Ist euer Blatt veraltet, klicke oben auf «Vereinsblatt drucken». Sonst klicke unter «Notfall» auf «Vereinsblatt verloren?» und dann auf «Neues Vereinsblatt drucken». Bestätige.
4. Drucke das neue Blatt aus und vernichte das alte. Das alte funktioniert nicht mehr.

Ist die [Treuhand](#treuhand) eingeschaltet, fehlt dieser Knopf. Schalte sie aus, dabei entsteht ein neues Blatt. Danach kannst du sie mit dem neuen Blatt wieder einschalten.

**Ohne Blatt, ohne Admin-Schlüssel und ohne Treuhand** lassen sich die verschlüsselten Daten nicht mehr öffnen.

## Treuhand {#treuhand}

Mit der Treuhand legt der Verein seinen Notfallschlüssel verschlüsselt bei der Plattform ab. Das hilft, wenn ihr alle Schlüssel und das Blatt verliert. Dafür **kann die Plattform damit alle Daten des Vereins lesen**. Sie kann damit auch den neuen Schlüssel eines Admins freigeben.

Die Treuhand ist freiwillig und am Anfang aus. Entscheidet das im Vorstand. Du findest sie unter «Notfall» bei «Treuhand bei der Plattform», aber nur, wenn die Plattform die Treuhand anbietet.

- **Einschalten:** Gib das Wiederherstellungsblatt des Vereins ein und klicke auf «Treuhand einschalten».
- **Ausschalten:** Klicke auf «Treuhand ausschalten» und drucke das neue Blatt aus. Das alte ist danach wertlos. Ältere Daten kann die Plattform weiterhin lesen.

**Ohne Treuhand** kann euch die Plattform verschlüsselte Daten nicht zurückholen. Bewahrt dann das Blatt besonders gut auf.

## Daten verschlüsseln {#daten-verschluesseln}

Hier verschlüsselst du nachträglich, was noch unverschlüsselt oder mit einem alten Schlüssel gespeichert ist. Das gibt es bei Daten von früher, bei Anwesenheiten von Personen, die noch nicht freigegeben waren, und nach [neuen Schlüsseln](#neue-schluessel).

1. Steht unter den Dingen zu tun «… Einträge verschlüsseln», klicke auf «Jetzt verschlüsseln».
2. Lass den Tab offen, bis es fertig ist.

**Sonst** liegen diese Einträge weiter nur im Klartext oder mit dem alten Schlüssel auf dem Server. Auch danach behält der Server vorerst eine Klartext-Kopie, bis die [Umstellung](verschluesselung.md) fertig ist.
