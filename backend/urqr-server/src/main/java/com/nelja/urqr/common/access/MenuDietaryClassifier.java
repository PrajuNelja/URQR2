package com.nelja.urqr.common.access;

import java.util.Locale;
import java.util.regex.Pattern;

/**
 * Classifies menu items as Vegetarian or Non-Vegetarian from category and item names
 * so newly created and existing items filter accurately in POS and Customer Web.
 */
public final class MenuDietaryClassifier {
    private static final Pattern NON_VEG_PATTERN = Pattern.compile(
            "\\b(non[-\\s]?veg|non[-\\s]?vegetarian|chicken|mutton|fish|prawns?|shrimps?|crabs?|lobsters?|salmon|tuna|seafood|calamari|squid|mussels?|pomfret|eggs?|omelets?|omelettes?|meat|beef|pork|lamb|bacon|ham|steaks?|wagyu|ribeye|pepperoni|keema|sausages?|salami|duck|turkey)\\b",
            Pattern.CASE_INSENSITIVE);

    private static final Pattern VEG_EXPLICIT_PATTERN = Pattern.compile(
            "\\b(veg|vegetarian|vegan|jain|paneer|tofu|dal|dosa|idli|vada|roti|naan|kulcha|paratha|beverages?|drinks?|juice|coffee|espresso|latte|cappuccino|tea|chai|lassi|shake|soda|lime|water|desserts?|cakes?|ice\\s*cream|gulab|halwa|sweets?|salads?)\\b",
            Pattern.CASE_INSENSITIVE);

    private MenuDietaryClassifier() { }

    public static String normalizeDietaryType(String raw, String categoryName, String itemName) {
        if (raw != null && !raw.isBlank()) {
            String clean = raw.trim().toUpperCase(Locale.ROOT).replace('-', '_');
            if ("ALL".equals(clean) || "VEG".equals(clean) || "EGG".equals(clean)
                    || "NON_VEG".equals(clean) || "JAIN".equals(clean)) {
                return clean;
            }
        }
        String cleanItem = itemName == null ? "" : itemName.trim().toLowerCase(Locale.ROOT);
        if (cleanItem.contains("jain")) {
            return "JAIN";
        }
        if (Pattern.compile("\\b(eggs?|omelets?|omelettes?)\\b", Pattern.CASE_INSENSITIVE).matcher(cleanItem).find()
                && !Pattern.compile("\\b(chicken|mutton|fish|prawns?|meat|beef|pork|lamb|seafood)\\b", Pattern.CASE_INSENSITIVE)
                        .matcher(cleanItem).find()) {
            return "EGG";
        }
        return isVegetarian(categoryName, itemName) ? "VEG" : "NON_VEG";
    }

    public static boolean isVegetarianDietaryType(String dietaryType, String categoryName, String itemName) {
        String normalized = normalizeDietaryType(dietaryType, categoryName, itemName);
        if ("VEG".equals(normalized) || "JAIN".equals(normalized)) {
            return true;
        }
        if ("EGG".equals(normalized) || "NON_VEG".equals(normalized)) {
            return false;
        }
        return isVegetarian(categoryName, itemName);
    }

    public static boolean isVegetarian(String categoryName, String itemName) {
        String cleanItem = itemName == null ? "" : itemName.trim().toLowerCase(Locale.ROOT);
        String cleanCategory = categoryName == null ? "" : categoryName.trim().toLowerCase(Locale.ROOT);

        if (NON_VEG_PATTERN.matcher(cleanItem).find()) {
            return false;
        }
        if (NON_VEG_PATTERN.matcher(cleanCategory).find()
                && !VEG_EXPLICIT_PATTERN.matcher(cleanItem).find()) {
            return false;
        }
        if (VEG_EXPLICIT_PATTERN.matcher(cleanItem).find()
                || VEG_EXPLICIT_PATTERN.matcher(cleanCategory).find()) {
            return true;
        }
        return true;
    }
}
