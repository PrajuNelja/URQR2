package com.nelja.urqr.customer;

import com.nelja.urqr.auth.hotel.Hotel;
import com.nelja.urqr.auth.hotel.HotelRepository;
import com.nelja.urqr.auth.security.HotelRlsContext;
import com.nelja.urqr.common.access.MenuDietaryClassifier;
import com.nelja.urqr.common.access.MenuLocalizationService;
import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.cache.annotation.Cacheable;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

/** Caches hotel menu data after the QR token has been validated on every request. */
@Service
public class PublicMenuCacheService {

    private final JdbcTemplate jdbc;
    private final HotelRepository hotels;
    private final HotelRlsContext rls;
    private final MenuLocalizationService localization;

    @Autowired
    public PublicMenuCacheService(JdbcTemplate jdbc, HotelRepository hotels, HotelRlsContext rls,
            @Autowired(required = false) MenuLocalizationService localization) {
        this.jdbc = jdbc;
        this.hotels = hotels;
        this.rls = rls;
        this.localization = localization;
    }

    public PublicMenuCacheService(JdbcTemplate jdbc, HotelRepository hotels, HotelRlsContext rls) {
        this(jdbc, hotels, rls, null);
    }

    @Transactional(readOnly = true)
    @Cacheable(cacheNames = "publicMenu", key = "#hotelId", sync = true)
    public MenuSnapshot forHotel(String hotelId) {
        Hotel hotel = hotels.findByIdAndStatus(hotelId, "ACTIVE")
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND,
                        "Customer QR order not found"));
        rls.bindHotel(hotel.getId());
        Map<String, Map<String, Map<String, String>>> categoryTranslations = new HashMap<>();
        List<CustomerPublicApiService.CategoryResponse> categories = jdbc.query("""
                SELECT id, name, translations::text AS translations_json FROM menu_category
                 WHERE hotel_id = ? AND active = TRUE
                 ORDER BY name, id
                """, (rs, row) -> {
            String catId = rs.getString("id");
            Map<String, Map<String, String>> tr = parseTranslations(rs.getString("translations_json"));
            if (!tr.isEmpty()) categoryTranslations.put(catId, tr);
            return new CustomerPublicApiService.CategoryResponse(catId, rs.getString("name"));
        }, hotel.getId());

        Map<String, Map<String, Map<String, String>>> itemTranslations = new HashMap<>();
        List<CustomerPublicApiService.MenuItemResponse> items = jdbc.query("""
                SELECT i.id, i.category_id, c.name AS category_name, i.name, i.price, i.available,
                       i.is_vegetarian, i.dietary_type, i.description, i.cgst_rate, i.sgst_rate,
                       i.image_url, i.kitchen_station,
                       i.allergens::text AS allergens_json, i.spice_level, i.spice_required,
                       i.translations::text AS translations_json
                  FROM menu_item i
                  JOIN menu_category c ON c.hotel_id = i.hotel_id AND c.id = i.category_id
                 WHERE i.hotel_id = ? AND i.active = TRUE AND c.active = TRUE
                 ORDER BY c.name, i.name, i.id
                """, (rs, row) -> {
            String itemId = rs.getString("id");
            String catName = rs.getString("category_name");
            String itemName = rs.getString("name");
            String rawType = rs.getString("dietary_type");
            String effectiveType = MenuDietaryClassifier.normalizeDietaryType(rawType, catName, itemName);
            boolean veg = MenuDietaryClassifier.isVegetarianDietaryType(effectiveType, catName, itemName);
            List<String> itemAllergens = parseAllergens(rs.getString("allergens_json"));
            String spiceLevel = rs.getString("spice_level") == null ? "NONE" : rs.getString("spice_level");
            boolean spiceRequired = rs.getBoolean("spice_required");
            Map<String, Map<String, String>> tr = parseTranslations(rs.getString("translations_json"));
            if (!tr.isEmpty()) itemTranslations.put(itemId, tr);
            return new CustomerPublicApiService.MenuItemResponse(
                    itemId, rs.getString("category_id"), itemName,
                    toPaise(rs.getBigDecimal("price")), rs.getBigDecimal("cgst_rate"),
                    rs.getBigDecimal("sgst_rate"), rs.getBoolean("available"),
                    veg,
                    rs.getString("description"),
                    rs.getString("image_url"), List.of(), effectiveType,
                    rs.getString("kitchen_station"), null, null, null, null,
                    null, itemName, itemAllergens, spiceLevel, spiceRequired);
        }, hotel.getId());

        Map<String, Map<String, Map<String, String>>> addonTranslations = new HashMap<>();
        if (!items.isEmpty()) {
            String placeholders = String.join(",", Collections.nCopies(items.size(), "?"));
            List<Object> parameters = new ArrayList<>();
            parameters.add(hotel.getId());
            List<String> itemIds = items.stream().map(CustomerPublicApiService.MenuItemResponse::id).toList();
            parameters.addAll(itemIds);
            Map<String, List<CustomerPublicApiService.MenuAddonResponse>> addonsByItem = new HashMap<>();
            jdbc.query("""
                    SELECT menu_item_id, id, name, price_delta, sort_order,
                           allergens::text AS allergens_json, translations::text AS translations_json
                      FROM menu_item_addon
                     WHERE hotel_id = ? AND menu_item_id IN (%s)
                       AND active = TRUE AND available = TRUE
                     ORDER BY menu_item_id, sort_order, name, id
                    """.formatted(placeholders), (rs, row) -> {
                String itemId = rs.getString("menu_item_id");
                String addonId = rs.getString("id");
                Map<String, Map<String, String>> tr = parseTranslations(rs.getString("translations_json"));
                if (!tr.isEmpty()) addonTranslations.put(addonId, tr);
                addonsByItem.computeIfAbsent(itemId, ignored -> new ArrayList<>()).add(
                        new CustomerPublicApiService.MenuAddonResponse(addonId,
                                rs.getString("name"), toPaise(rs.getBigDecimal("price_delta")), true,
                                rs.getInt("sort_order"), parseAllergens(rs.getString("allergens_json")),
                                rs.getString("name")));
                return itemId;
            }, parameters.toArray());
            items = items.stream().map(item -> new CustomerPublicApiService.MenuItemResponse(
                    item.id(), item.categoryId(), item.name(), item.pricePaise(), item.cgstRate(), item.sgstRate(),
                    item.available(), item.veg(), item.description(), item.imageUrl(),
                    List.copyOf(addonsByItem.getOrDefault(item.id(), List.of())), item.dietaryType(),
                    item.kitchenStation(), item.stationLabel(), item.prepTimeMinutes(),
                    item.etaMinMinutes(), item.etaMaxMinutes(), item.promo(), item.englishName(),
                    item.allergens(), item.spiceLevel(), item.spiceRequired())).toList();
        }
        return new MenuSnapshot(hotel.getName(), categories, items,
                Map.copyOf(categoryTranslations), Map.copyOf(itemTranslations), Map.copyOf(addonTranslations));
    }

    private List<String> parseAllergens(String json) {
        return localization != null ? localization.parseAllergensJson(json) : List.of();
    }

    private Map<String, Map<String, String>> parseTranslations(String json) {
        return localization != null ? localization.parseTranslationsJson(json) : Map.of();
    }

    private static long toPaise(BigDecimal amount) {
        try {
            return amount.movePointRight(2).longValueExact();
        } catch (ArithmeticException exception) {
            throw new IllegalStateException("Menu price cannot be represented in paise", exception);
        }
    }

    public record MenuSnapshot(
            String hotelName,
            List<CustomerPublicApiService.CategoryResponse> categories,
            List<CustomerPublicApiService.MenuItemResponse> items,
            Map<String, Map<String, Map<String, String>>> categoryTranslations,
            Map<String, Map<String, Map<String, String>>> itemTranslations,
            Map<String, Map<String, Map<String, String>>> addonTranslations) implements java.io.Serializable {
        public MenuSnapshot(String hotelName, List<CustomerPublicApiService.CategoryResponse> categories,
                List<CustomerPublicApiService.MenuItemResponse> items) {
            this(hotelName, categories, items, Map.of(), Map.of(), Map.of());
        }
    }
}
