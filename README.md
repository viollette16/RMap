# SIGMAP

Appli web de consultation du **canevas géodésique de Rennes Métropole** : les stations du canevas et les repères de nivellement, sur le plan de ville et l'orthophotographie de la métropole.

- Recherche par numéro de point (indice) ou par adresse de repère.
- Filtres pour afficher les stations et les repères de nivellement.
- « Points autour de moi » par géolocalisation, classés par distance.
- Fiche de chaque point : coordonnées CC48, altitude, adresse ; copie en un clic.
- Fiche signalétique PDF des stations : l'appli vérifie qu'elle existe avant de proposer le lien (certains liens publiés renvoient une erreur 404), puis l'affiche dans l'appli ou la télécharge.
- Fond de plan : plan de ville Rennes Métropole, orthophotographie 2025 en option avec réglage d'opacité.
- Lien direct vers un point : `#S2729` (station) ou `#R678` (repère).
- Installable sur téléphone, utilisable hors connexion : les données sont gardées sur l'appareil et actualisées au plus une fois par jour, les tuiles déjà vues restent en cache.

## Données

Open data Rennes Métropole, licence ODbL :
- [Stations du canevas géodésique](https://data.rennesmetropole.fr/explore/dataset/stations-du-canevas-geodesique-de-rennes-metropole/)
- [Repères de nivellement du canevas géodésique](https://data.rennesmetropole.fr/explore/dataset/reperes-de-nivellement-du-canevas-geodesique-de-rennes-metropole/)

Tout est lu directement depuis le navigateur (API Opendatasoft, tuiles GeoWebCache et fiches PDF de Rennes Métropole) : il n'y a ni serveur, ni base de données, ni étape de build.

## Déploiement

Site statique (HTML, CSS, JavaScript en modules) publié tel quel par Netlify. Aucune dépendance à installer ; la bibliothèque cartographique MapLibre GL JS est chargée depuis unpkg.

Pour tester en local, servir le dossier en HTTP (les modules JavaScript ne fonctionnent pas en `file://`) :

```
python -m http.server 8080
```

## Surprises de calendrier

`festif.js` change l'apparence des points certains jours, sans toucher à la sélection ni à la distinction station / repère :
1er avril (œufs), 14 juillet (bleu-blanc-rouge), 31 octobre (citrouilles et repères violets), 24 au 31 décembre (cadeaux, sapins et neige pendant 10 s, coupée si l'appareil demande moins d'animations).
Aperçu à toute date : `?fete=paques`, `?fete=juillet`, `?fete=halloween` ou `?fete=noel`.
