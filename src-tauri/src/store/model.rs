//! Types normalisés du Store, miroir de `src/types/store.ts`. Chaque
//! fournisseur (Steam, IsThereAnyDeal…) est converti vers ces formes : les
//! composants de l'interface ne connaissent qu'elles.

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Money {
    pub amount: f64,
    /// Code ISO 4217 : un prix n'est jamais affiché sans sa devise.
    pub currency: String,
}

impl Money {
    /// Montant en centimes renvoyé par Steam.
    pub fn from_cents(cents: i64, currency: &str) -> Self {
        Money { amount: cents as f64 / 100.0, currency: currency.to_string() }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LowestPrice {
    pub price: Money,
    pub store: String,
    pub date: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PriceSummary {
    pub current: Money,
    pub regular: Option<Money>,
    pub cut: i64,
    /// Boutique de ce prix.
    pub store: String,
    pub lowest: Option<LowestPrice>,
    /// Fin de la promotion (AAAA-MM-JJ), si la boutique la donne.
    pub deal_ends_at: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Rating {
    /// Source toujours affichée (« Metacritic », « Steam »).
    pub source: String,
    pub label: String,
    /// Note sur 100 ; `None` quand la source ne donne qu'un nombre d'avis.
    pub score: Option<i64>,
    pub count: Option<i64>,
    pub url: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Requirements {
    /// Paires (intitulé, valeur), dans l'ordre de la fiche.
    pub minimum: Vec<(String, String)>,
    pub recommended: Option<Vec<(String, String)>>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StoreGame {
    pub id: String,
    pub title: String,
    pub steam_app_id: Option<String>,
    pub short_description: String,
    pub description: String,
    pub developer: Option<String>,
    pub publisher: Option<String>,
    pub genres: Vec<String>,
    pub release_date: Option<String>,
    pub coming_soon: bool,
    pub cover_url: Option<String>,
    pub hero_url: Option<String>,
    /// Bandeau officiel (adresse exacte fournie par la boutique).
    pub header_url: Option<String>,
    pub logo_url: Option<String>,
    pub screenshots: Vec<String>,
    pub trailer_url: Option<String>,
    pub platforms: Vec<String>,
    pub stores: Vec<String>,
    pub free: bool,
    /// `None` : aucun prix vérifié. On n'en invente jamais.
    pub price: Option<PriceSummary>,
    pub ratings: Vec<Rating>,
    pub requirements: Option<Requirements>,
    /// Plus petit = plus populaire.
    pub popularity: i64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StoreOffer {
    pub store: String,
    /// « Standard », « Deluxe Edition »… jamais mélangées.
    pub edition: String,
    pub price: Money,
    pub regular: Option<Money>,
    pub cut: i64,
    pub region: String,
    pub url: String,
    /// Dernière vérification (timestamp Unix).
    pub checked_at: i64,
    pub drm: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PricePoint {
    pub date: String,
    pub price: f64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StoreRail {
    pub id: String,
    pub title: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub subtitle: Option<String>,
    pub games: Vec<StoreGame>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StoreHome {
    pub featured: Vec<StoreGame>,
    pub rails: Vec<StoreRail>,
    /// Source injoignable : listes issues du cache.
    pub cached: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum StoreSort {
    #[default]
    Popularity,
    PriceAsc,
    PriceDesc,
    Cut,
    Release,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum ReleaseFilter {
    #[default]
    Any,
    Released,
    Upcoming,
    Recent,
}

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct StoreQuery {
    pub text: String,
    pub genres: Vec<String>,
    pub publisher: Option<String>,
    pub min_price: Option<f64>,
    pub max_price: Option<f64>,
    pub free_only: bool,
    pub deals_only: bool,
    pub release: ReleaseFilter,
    pub min_cut: Option<i64>,
    pub sort: StoreSort,
    pub offset: usize,
    pub limit: usize,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StoreResults {
    pub items: Vec<StoreGame>,
    pub total: usize,
    pub cached: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StoreFacets {
    pub genres: Vec<String>,
    pub publishers: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StoreGameDetails {
    pub game: StoreGame,
    pub offers: Vec<StoreOffer>,
    pub history: Vec<PricePoint>,
    pub cached: bool,
    pub prices_checked_at: Option<i64>,
    /// Sources des prix affichés, pour l'attribution (« Steam », « IsThereAnyDeal »).
    pub sources: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WishlistEntry {
    pub game_id: String,
    pub added_at: i64,
    pub target_price: Option<f64>,
    pub alerted: bool,
}

/// Ce que l'accueil sait de la bibliothèque, pour les recommandations.
#[derive(Debug, Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct LibraryProfile {
    pub genres: Vec<String>,
    pub owned_steam_ids: Vec<String>,
}
