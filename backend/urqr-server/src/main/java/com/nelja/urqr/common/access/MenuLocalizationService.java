package com.nelja.urqr.common.access;

import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import org.springframework.stereotype.Service;

/**
 * Shared Feature 4 (Multilingual Menu, Allergen Matrix & Spice Customizer) policy and translation engine.
 * Lives in common::access so catalog, customer, order, auth, and kitchen modules share exact contracts cleanly.
 */
@Service
public class MenuLocalizationService {

    public static final String DEFAULT_LOCALE = "en";
    public static final String DEFAULT_CROSS_CONTACT_DISCLAIMER =
            "Prepared in a shared kitchen where nuts, dairy, gluten, soy, and sesame may be handled.";
    public static final List<String> SUPPORTED_LOCALES = List.of("en", "hi", "kn", "ta");
    public static final List<String> STANDARD_ALLERGENS =
            List.of("NUTS", "DAIRY", "GLUTEN", "SOY", "SHELLFISH", "EGGS", "SESAME");
    public static final List<String> STANDARD_SPICE_LEVELS = List.of("NONE", "MILD", "MEDIUM", "SPICY");

    private static final TypeReference<List<String>> LIST_TYPE = new TypeReference<>() { };
    private static final TypeReference<Map<String, Map<String, String>>> TRANSLATIONS_TYPE = new TypeReference<>() { };

    private static final Map<String, Map<String, String>> ALLERGEN_LABELS = Map.of(
            "NUTS", Map.of("en", "Nuts", "hi", "मेवे (नट्स)", "kn", "ಬೀಜಗಳು", "ta", "கொட்டைகள்"),
            "DAIRY", Map.of("en", "Dairy", "hi", "डेयरी / दूध", "kn", "ಹಾಲು / ಡೈರಿ", "ta", "பால் பொருட்கள்"),
            "GLUTEN", Map.of("en", "Gluten", "hi", "ग्लूटेन", "kn", "ಗ್ಲುಟನ್", "ta", "குளுட்டன்"),
            "SOY", Map.of("en", "Soy", "hi", "सोया", "kn", "ಸೋಯಾ", "ta", "சோயா"),
            "SHELLFISH", Map.of("en", "Shellfish", "hi", "शेलफिश", "kn", "ಶೆಲ್‌ಫಿಶ್", "ta", "கடல் சிப்பி"),
            "EGGS", Map.of("en", "Eggs", "hi", "अंडा", "kn", "ಮೊಟ್ಟೆ", "ta", "முட்டை"),
            "SESAME", Map.of("en", "Sesame", "hi", "तिल", "kn", "ಎಳ್ಳು", "ta", "எள்")
    );

    private static final Map<String, Map<String, String>> SPICE_LABELS = Map.of(
            "NONE", Map.of("en", "No Spice", "hi", "बिना मिर्च", "kn", "ಖಾರ ಇಲ್ಲ", "ta", "காரம் இல்லை"),
            "MILD", Map.of("en", "Mild", "hi", "हल्का तीखा", "kn", "ಮಧ್ಯಮ ಕಡಿಮೆ", "ta", "மிதமான காரம்"),
            "MEDIUM", Map.of("en", "Medium", "hi", "मध्यम तीखा", "kn", "ಮಧ್ಯಮ ಖಾರ", "ta", "சாதாரண காரம்"),
            "SPICY", Map.of("en", "Spicy", "hi", "तीखा", "kn", "ಹೆಚ್ಚು ಖಾರ", "ta", "அதிக காரம்")
    );

    private static final Map<String, Map<String, String>> DIETARY_LABELS = Map.of(
            "VEG", Map.of("en", "Veg", "hi", "शाकाहारी", "kn", "ಸಸ್ಯಾಹಾರಿ", "ta", "சைவம்"),
            "EGG", Map.of("en", "Egg", "hi", "अंडा युक्त", "kn", "ಮೊಟ್ಟೆ", "ta", "முட்டை"),
            "NON_VEG", Map.of("en", "Non-Veg", "hi", "मांसाहारी", "kn", "ಮಾಂಸಾಹಾರಿ", "ta", "அசைவம்"),
            "JAIN", Map.of("en", "Jain", "hi", "जैन", "kn", "ಜೈನ್", "ta", "ஜெயின்")
    );

    private static final Map<String, Map<String, String>> STATUS_LABELS = Map.of(
            "PLACED", Map.of("en", "Placed", "hi", "ऑर्डर दर्ज", "kn", "ಆರ್ಡರ್ ಸ್ವೀಕರಿಸಲಾಗಿದೆ", "ta", "ஆர்டர் பதிவு"),
            "QUEUED", Map.of("en", "Queued", "hi", "कतार में", "kn", "ಸರದಿಯಲ್ಲಿ", "ta", "வரிசையில்"),
            "PREPARING", Map.of("en", "Preparing", "hi", "बन रहा है", "kn", "ತಯಾರಾಗುತ್ತಿದೆ", "ta", "தயாராகிறது"),
            "READY", Map.of("en", "Ready", "hi", "तैयार है", "kn", "ಸಿದ್ಧವಾಗಿದೆ", "ta", "தயார்"),
            "SERVED", Map.of("en", "Served", "hi", "परोसा गया", "kn", "ಬಡಿಸಲಾಗಿದೆ", "ta", "பரிமாறப்பட்டது"),
            "CANCELLED", Map.of("en", "Cancelled", "hi", "रद्द", "kn", "ರದ್ದು", "ta", "ரத்து")
    );

    private final ObjectMapper objectMapper;

    public MenuLocalizationService(ObjectMapper objectMapper) {
        this.objectMapper = objectMapper;
    }

    public MultilingualHotelConfig extractConfig(Map<String, Object> receiptDetails) {
        if (receiptDetails == null) {
            return MultilingualHotelConfig.defaults();
        }
        boolean platformEnabled = !(receiptDetails.get("multilingualEnabled") instanceof Boolean b) || b;
        boolean managerEnabled = !(receiptDetails.get("guestMultilingualEnabled") instanceof Boolean b) || b;
        List<String> enabledLocales = parseLocales(receiptDetails.get("enabledLocales"));
        String defaultLocale = normalizeSupportedLocale(
                receiptDetails.get("defaultLocale") instanceof String s ? s : DEFAULT_LOCALE,
                enabledLocales);
        String defaultSpice = normalizeSpiceLevel(
                receiptDetails.get("defaultSpiceLevel") instanceof String s ? s : "MEDIUM");
        if ("NONE".equals(defaultSpice)) {
            defaultSpice = "MEDIUM";
        }
        String disclaimer = receiptDetails.get("crossContactDisclaimer") instanceof String s && !s.isBlank()
                ? s.trim()
                : DEFAULT_CROSS_CONTACT_DISCLAIMER;
        boolean allergyAlertEnabled = !(receiptDetails.get("allergyAlertEnabled") instanceof Boolean b) || b;
        return new MultilingualHotelConfig(
                platformEnabled,
                platformEnabled && managerEnabled,
                enabledLocales,
                defaultLocale,
                defaultSpice,
                disclaimer,
                allergyAlertEnabled);
    }

    public String resolveActiveLocale(String requestedLocale, MultilingualHotelConfig config) {
        if (config == null || !config.platformEnabled() || !config.active()) {
            return DEFAULT_LOCALE;
        }
        if (requestedLocale == null || requestedLocale.isBlank()) {
            return config.defaultLocale();
        }
        String clean = requestedLocale.trim().toLowerCase(Locale.ROOT);
        int dash = clean.indexOf('-');
        if (dash > 0) {
            clean = clean.substring(0, dash);
        }
        if (config.enabledLocales().contains(clean)) {
            return clean;
        }
        return config.defaultLocale();
    }

    public String resolveText(String englishFallback, Map<String, Map<String, String>> translations,
            String locale, String field) {
        if (locale == null || DEFAULT_LOCALE.equals(locale) || translations == null || translations.isEmpty()) {
            return englishFallback;
        }
        Map<String, String> byField = translations.get(locale);
        if (byField == null) {
            return englishFallback;
        }
        String translated = byField.get(field);
        return translated != null && !translated.isBlank() ? translated.trim() : englishFallback;
    }

    public List<String> normalizeAllergens(Collection<String> rawAllergens) {
        if (rawAllergens == null || rawAllergens.isEmpty()) {
            return List.of();
        }
        Set<String> clean = new LinkedHashSet<>();
        for (String value : rawAllergens) {
            if (value == null || value.isBlank()) continue;
            String normalized = value.trim().toUpperCase(Locale.ROOT).replace(' ', '_');
            if ("NUT".equals(normalized) || "PEANUTS".equals(normalized) || "TREE_NUTS".equals(normalized)) {
                normalized = "NUTS";
            } else if ("MILK".equals(normalized)) {
                normalized = "DAIRY";
            } else if ("EGG".equals(normalized)) {
                normalized = "EGGS";
            }
            if (!STANDARD_ALLERGENS.contains(normalized)) {
                throw new IllegalArgumentException("Unsupported allergen code: " + value);
            }
            clean.add(normalized);
        }
        return List.copyOf(clean);
    }

    public List<String> parseAllergensJson(String rawJson) {
        if (rawJson == null || rawJson.isBlank()) {
            return List.of();
        }
        try {
            List<String> parsed = objectMapper.readValue(rawJson, LIST_TYPE);
            Set<String> out = new LinkedHashSet<>();
            for (String s : parsed) {
                if (s != null && STANDARD_ALLERGENS.contains(s.trim().toUpperCase(Locale.ROOT))) {
                    out.add(s.trim().toUpperCase(Locale.ROOT));
                }
            }
            return List.copyOf(out);
        } catch (Exception ignored) {
            return List.of();
        }
    }

    public String toAllergensJson(Collection<String> allergens) {
        try {
            return objectMapper.writeValueAsString(normalizeAllergens(allergens));
        } catch (Exception ex) {
            throw new IllegalArgumentException("Invalid allergens payload", ex);
        }
    }

    public Map<String, Map<String, String>> normalizeTranslations(Map<String, Map<String, String>> raw) {
        if (raw == null || raw.isEmpty()) {
            return Map.of();
        }
        Map<String, Map<String, String>> out = new LinkedHashMap<>();
        for (Map.Entry<String, Map<String, String>> entry : raw.entrySet()) {
            if (entry.getKey() == null || entry.getValue() == null) continue;
            String locale = entry.getKey().trim().toLowerCase(Locale.ROOT);
            if (!SUPPORTED_LOCALES.contains(locale) || DEFAULT_LOCALE.equals(locale)) continue;
            Map<String, String> fields = new LinkedHashMap<>();
            for (Map.Entry<String, String> fieldEntry : entry.getValue().entrySet()) {
                if (fieldEntry.getKey() == null || fieldEntry.getValue() == null) continue;
                String fieldName = fieldEntry.getKey().trim();
                String fieldVal = fieldEntry.getValue().trim();
                if (!fieldName.isEmpty() && !fieldVal.isEmpty() && fieldVal.length() <= 500) {
                    fields.put(fieldName, fieldVal);
                }
            }
            if (!fields.isEmpty()) {
                out.put(locale, Collections.unmodifiableMap(fields));
            }
        }
        return out.isEmpty() ? Map.of() : Collections.unmodifiableMap(out);
    }

    public Map<String, Map<String, String>> parseTranslationsJson(String rawJson) {
        if (rawJson == null || rawJson.isBlank()) {
            return Map.of();
        }
        try {
            Map<String, Map<String, String>> parsed = objectMapper.readValue(rawJson, TRANSLATIONS_TYPE);
            return normalizeTranslations(parsed);
        } catch (Exception ignored) {
            return Map.of();
        }
    }

    public String toTranslationsJson(Map<String, Map<String, String>> translations) {
        try {
            return objectMapper.writeValueAsString(normalizeTranslations(translations));
        } catch (Exception ex) {
            throw new IllegalArgumentException("Invalid translations payload", ex);
        }
    }

    public String normalizeSpiceLevel(String raw) {
        if (raw == null || raw.isBlank()) {
            return "NONE";
        }
        String clean = raw.trim().toUpperCase(Locale.ROOT);
        if (!STANDARD_SPICE_LEVELS.contains(clean)) {
            throw new IllegalArgumentException("Unsupported spice level: " + raw);
        }
        return clean;
    }

    public List<String> mergeAllergens(List<String> first, List<String> second) {
        Set<String> merged = new LinkedHashSet<>();
        if (first != null) merged.addAll(first);
        if (second != null) merged.addAll(second);
        return List.copyOf(merged);
    }

    /**
     * Scenario 4.5: Regional script cooking notes render cleanly on KDS screens,
     * while ESC/POS paper receipts print `[SEE KDS NOTE]` to avoid `????` boxes.
     */
    public String sanitizeNoteForThermalPrinter(String customerNote) {
        if (customerNote == null || customerNote.isBlank()) {
            return "";
        }
        String trimmed = customerNote.trim();
        for (int i = 0; i < trimmed.length(); i++) {
            char ch = trimmed.charAt(i);
            if (ch < 0x20 || ch > 0x7E) {
                return "[SEE KDS NOTE]";
            }
        }
        return trimmed;
    }

    public String localizeAllergenLabel(String code, String locale) {
        Map<String, String> labels = ALLERGEN_LABELS.get(code);
        if (labels == null) return code;
        return labels.getOrDefault(locale, labels.getOrDefault("en", code));
    }

    public String localizeSpiceLabel(String code, String locale) {
        Map<String, String> labels = SPICE_LABELS.get(code);
        if (labels == null) return code;
        return labels.getOrDefault(locale, labels.getOrDefault("en", code));
    }

    public String localizeDietaryLabel(String code, String locale) {
        Map<String, String> labels = DIETARY_LABELS.get(code);
        if (labels == null) return code;
        return labels.getOrDefault(locale, labels.getOrDefault("en", code));
    }

    public String localizeKitchenStatus(String status, String locale) {
        if (status == null) return "";
        Map<String, String> labels = STATUS_LABELS.get(status.trim().toUpperCase(Locale.ROOT));
        if (labels == null) return status;
        return labels.getOrDefault(locale, labels.getOrDefault("en", status));
    }

    public Map<String, String> statusLabelsForLocale(String locale) {
        Map<String, String> out = new LinkedHashMap<>();
        for (String status : List.of("PLACED", "QUEUED", "PREPARING", "READY", "SERVED", "CANCELLED")) {
            out.put(status, localizeKitchenStatus(status, locale));
        }
        return out;
    }

    public Map<String, String> allergenLabelsForLocale(String locale) {
        Map<String, String> out = new LinkedHashMap<>();
        for (String code : STANDARD_ALLERGENS) {
            out.put(code, localizeAllergenLabel(code, locale));
        }
        return out;
    }

    public Map<String, String> spiceLabelsForLocale(String locale) {
        Map<String, String> out = new LinkedHashMap<>();
        for (String code : STANDARD_SPICE_LEVELS) {
            out.put(code, localizeSpiceLabel(code, locale));
        }
        return out;
    }

    private List<String> parseLocales(Object raw) {
        Set<String> locales = new LinkedHashSet<>();
        locales.add(DEFAULT_LOCALE);
        if (raw instanceof Collection<?> col) {
            for (Object entry : col) {
                if (entry == null) continue;
                String clean = entry.toString().trim().toLowerCase(Locale.ROOT);
                if (SUPPORTED_LOCALES.contains(clean)) {
                    locales.add(clean);
                }
            }
        }
        return new ArrayList<>(locales);
    }

    private String normalizeSupportedLocale(String raw, List<String> enabled) {
        if (raw == null || raw.isBlank()) return DEFAULT_LOCALE;
        String clean = raw.trim().toLowerCase(Locale.ROOT);
        return enabled.contains(clean) ? clean : DEFAULT_LOCALE;
    }

    public record MultilingualHotelConfig(
            boolean platformEnabled,
            boolean active,
            List<String> enabledLocales,
            String defaultLocale,
            String defaultSpiceLevel,
            String crossContactDisclaimer,
            boolean allergyAlertEnabled) {

        public static MultilingualHotelConfig defaults() {
            return new MultilingualHotelConfig(
                    true,
                    true,
                    SUPPORTED_LOCALES,
                    DEFAULT_LOCALE,
                    "MEDIUM",
                    DEFAULT_CROSS_CONTACT_DISCLAIMER,
                    true);
        }
    }
}
