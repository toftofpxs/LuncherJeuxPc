use std::path::PathBuf;

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Platform {
    Steam,
    Epic,
    Ubisoft,
    Ea,
    Xbox,
    Rockstar,
    /// Jeu hors launcher repéré par le logiciel de la carte graphique
    /// (NVIDIA App, AMD Software) : lancé par son exécutable.
    Other,
}

impl Platform {
    pub fn as_str(self) -> &'static str {
        match self {
            Platform::Steam => "steam",
            Platform::Epic => "epic",
            Platform::Ubisoft => "ubisoft",
            Platform::Ea => "ea",
            Platform::Xbox => "xbox",
            Platform::Rockstar => "rockstar",
            Platform::Other => "other",
        }
    }
}

/// Jeu trouvé par un scanner, avant fusion avec la base locale.
#[derive(Debug, Clone)]
pub struct DetectedGame {
    pub platform: Platform,
    /// Identifiant propre à la plateforme (appid Steam, AppName Epic…).
    pub platform_id: String,
    pub title: String,
    pub install_path: Option<PathBuf>,
    pub executable: Option<PathBuf>,
    pub launch_uri: Option<String>,
    pub cover_url: Option<String>,
    pub backdrop_url: Option<String>,
    /// Taille sur le disque, quand la plateforme la connaît (sinon calculée
    /// en arrière-plan, voir `sizes`).
    pub size_bytes: Option<u64>,
    /// Version installée, telle que la plateforme la nomme.
    pub version: Option<String>,
    /// Date de la dernière mise à jour installée (timestamp Unix).
    pub last_updated: Option<i64>,
}

impl DetectedGame {
    pub fn id(&self) -> String {
        format!("{}:{}", self.platform.as_str(), self.platform_id)
    }
}

/// Jeu tel que stocké en base et envoyé à l'interface.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Game {
    pub id: String,
    pub title: String,
    pub platform: String,
    pub platform_id: String,
    pub install_path: Option<String>,
    pub executable: Option<String>,
    pub launch_uri: Option<String>,
    pub cover_url: Option<String>,
    pub backdrop_url: Option<String>,
    /// Fiche Steam correspondante (source des visuels et métadonnées), même
    /// pour un jeu installé via une autre plateforme.
    pub steam_app_id: Option<String>,
    /// Bandeau de la fiche Steam : visuel de secours quand la jaquette manque.
    pub header_url: Option<String>,
    pub description: Option<String>,
    pub publisher: Option<String>,
    pub release_year: Option<i32>,
    pub genres: Vec<String>,
    pub favorite: bool,
    pub last_played: Option<i64>,
    pub play_count: i64,
    pub added_at: i64,
    /// Temps de jeu total : celui rapporté par la plateforme (Steam) plus
    /// celui mesuré par le launcher.
    pub playtime_minutes: i64,
    pub achievements: Option<Achievements>,
    /// FPS moyen relevé par AMD Software (Adrenalin).
    pub average_fps: Option<f64>,
    pub developer: Option<String>,
    /// Date de sortie au format AAAA-MM-JJ.
    pub release_date: Option<String>,
    pub size_bytes: Option<i64>,
    pub installed_version: Option<String>,
    pub last_updated: Option<i64>,
    /// Temps de jeu corrigé à la main par l'utilisateur.
    pub playtime_adjusted: bool,
}

/// Entrée du centre de notifications.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Notification {
    pub id: i64,
    /// `new_game`, `update`, `patch`, `news`, `session`, `performance` ou `hub_update`.
    pub kind: String,
    pub title: String,
    pub body: Option<String>,
    pub game_id: Option<String>,
    pub url: Option<String>,
    pub created_at: i64,
    pub read: bool,
}

/// Une session récente, tous jeux confondus.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GameSession {
    pub game_id: String,
    pub started_at: i64,
    pub duration_seconds: Option<i64>,
}

/// Une session lancée depuis le Gaming Hub.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Session {
    pub started_at: i64,
    /// `None` : durée non mesurée (processus du jeu introuvable).
    pub duration_seconds: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Achievement {
    pub name: String,
    pub description: Option<String>,
    pub icon: Option<String>,
    pub achieved: bool,
    /// Timestamp Unix en secondes.
    pub unlocked_at: Option<i64>,
    /// Pourcentage mondial de joueurs l'ayant débloqué, quand la plateforme
    /// le fournit.
    #[serde(default)]
    pub rarity: Option<f64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Achievements {
    pub total: u32,
    pub unlocked: u32,
    /// Débloqués d'abord (plus récents en tête). Peut être plus court que
    /// `total` : la plateforme ne détaille pas toujours tous les succès.
    pub items: Vec<Achievement>,
}

/// Statistiques qu'une plateforme connaît déjà pour un jeu.
#[derive(Debug, Default)]
pub struct PlatformStats {
    pub playtime_minutes: i64,
    pub last_played: Option<i64>,
    pub achievements: Option<Achievements>,
}

#[derive(Debug, Default)]
pub struct Metadata {
    pub description: Option<String>,
    pub publisher: Option<String>,
    pub release_year: Option<i32>,
    pub genres: Vec<String>,
    pub header_url: Option<String>,
    pub developer: Option<String>,
    pub release_date: Option<String>,
}
