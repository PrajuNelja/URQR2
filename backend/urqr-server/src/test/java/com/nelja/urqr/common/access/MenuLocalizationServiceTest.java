package com.nelja.urqr.common.access;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

class MenuLocalizationServiceTest {

    private MenuLocalizationService service;

    @BeforeEach
    void setUp() {
        service = new MenuLocalizationService(new ObjectMapper());
    }

    @Test
    void extractsConfigAndFallsBackToEnglishWhenPlatformOrManagerDisabled() {
        var enabledCfg = service.extractConfig(Map.of(
                "multilingualEnabled", true,
                "guestMultilingualEnabled", true,
                "enabledLocales", List.of("en", "hi", "kn"),
                "defaultLocale", "hi",
                "defaultSpiceLevel", "MEDIUM",
                "allergyAlertEnabled", true));
        assertTrue(enabledCfg.platformEnabled());
        assertTrue(enabledCfg.active());
        assertEquals("hi", enabledCfg.defaultLocale());
        assertEquals("hi", service.resolveActiveLocale("hi-IN", enabledCfg));
        assertEquals("hi", service.resolveActiveLocale("ta", enabledCfg));

        var platformOffCfg = service.extractConfig(Map.of(
                "multilingualEnabled", false,
                "guestMultilingualEnabled", true,
                "enabledLocales", List.of("en", "hi"),
                "defaultLocale", "hi"));
        assertFalse(platformOffCfg.platformEnabled());
        assertFalse(platformOffCfg.active());
        assertEquals("en", service.resolveActiveLocale("hi", platformOffCfg));
    }

    @Test
    void resolvesTranslationsWithEnglishFallbackAndThermalAsciiGuard() {
        Map<String, Map<String, String>> translations = service.normalizeTranslations(Map.of(
                "hi", Map.of("name", "मसाला डोसा", "description", "क्रिस्पी डोसा"),
                "en", Map.of("name", "ShouldBeIgnoredForEn")));

        assertEquals("मसाला डोसा", service.resolveText("Masala Dosa", translations, "hi", "name"));
        assertEquals("Masala Dosa", service.resolveText("Masala Dosa", translations, "kn", "name"));
        assertEquals("Masala Dosa", service.resolveText("Masala Dosa", translations, "en", "name"));

        // Scenario 4.5: Regional notes stay on KDS, thermal paper prints [SEE KDS NOTE]
        assertEquals("[SEE KDS NOTE]", service.sanitizeNoteForThermalPrinter("बिना प्याज और लहसुन के बनायें"));
        assertEquals("No onion extra crispy", service.sanitizeNoteForThermalPrinter("  No onion extra crispy  "));
    }

    @Test
    void normalizesAllergensSpiceAndExtendedDietaryFilters() {
        List<String> allergens = service.normalizeAllergens(List.of("peanuts", "Milk", "egg", "NUTS", "sesame"));
        assertEquals(List.of("NUTS", "DAIRY", "EGGS", "SESAME"), allergens);
        assertEquals(List.of("NUTS", "DAIRY", "EGGS", "SESAME", "GLUTEN"),
                service.mergeAllergens(allergens, List.of("GLUTEN", "DAIRY")));
        assertThrows(IllegalArgumentException.class, () -> service.normalizeAllergens(List.of("UNKNOWN_TOXIN")));

        assertEquals("SPICY", service.normalizeSpiceLevel("spicy"));
        assertEquals("NONE", service.normalizeSpiceLevel(null));
        assertThrows(IllegalArgumentException.class, () -> service.normalizeSpiceLevel("VOLCANO"));

        assertEquals("EGG", MenuDietaryClassifier.normalizeDietaryType("egg", "Breakfast", "Boiled Egg"));
        assertEquals("JAIN", MenuDietaryClassifier.normalizeDietaryType("jain", "Mains", "Jain Paneer"));
        assertTrue(MenuDietaryClassifier.isVegetarianDietaryType("VEG", "Mains", "Dal Fry"));
        assertTrue(MenuDietaryClassifier.isVegetarianDietaryType("JAIN", "Mains", "Jain Dal"));
        assertFalse(MenuDietaryClassifier.isVegetarianDietaryType("EGG", "Breakfast", "Omelette"));
    }
}
