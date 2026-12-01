//! Fournisseurs de données du Store. Chacun convertit sa source vers les
//! types de `store::model` : changer de fournisseur ne touche ni la base ni
//! l'interface.
//!
//! - `steam` : catalogue, fiches et prix Steam (API publiques, sans clé)
//! - `itad`  : prix de toutes les boutiques autorisées, plus bas historique,
//!   historique et promotions (IsThereAnyDeal, clé API côté Rust)

pub mod itad;
pub mod steam;
