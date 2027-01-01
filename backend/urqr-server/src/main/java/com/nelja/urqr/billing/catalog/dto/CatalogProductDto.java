package com.nelja.urqr.billing.catalog.dto;

import java.math.BigDecimal;
import java.util.List;
import java.util.Map;

/** JSON view of a sellable menu product; it contains no persistence entity references. */
public record CatalogProductDto(
        String id,
        String categoryId,
        String name,
        BigDecimal price,
        boolean available,
        BigDecimal discountPercent,
        BigDecimal cgstRate,
        BigDecimal sgstRate,
        BigDecimal vatRate,
        String kitchenStation,
        String imageUrl,
        boolean vegetarian,
        String dietaryType,
        Integer prepTimeMinutes,
        List<String> allergens,
        String spiceLevel,
        boolean spiceRequired,
        Map<String, Map<String, String>> translations) {
    public CatalogProductDto(String id, String categoryId, String name, BigDecimal price, boolean available,
            BigDecimal discountPercent, BigDecimal cgstRate, BigDecimal sgstRate, BigDecimal vatRate) {
        this(id, categoryId, name, price, available, discountPercent, cgstRate, sgstRate, vatRate, "ALL", null, true, "ALL", null, List.of(), "NONE", false, Map.of());
    }

    public CatalogProductDto(String id, String categoryId, String name, BigDecimal price, boolean available,
            BigDecimal discountPercent, BigDecimal cgstRate, BigDecimal sgstRate, BigDecimal vatRate,
            String kitchenStation) {
        this(id, categoryId, name, price, available, discountPercent, cgstRate, sgstRate, vatRate,
                kitchenStation, null, true, "ALL", null, List.of(), "NONE", false, Map.of());
    }

    public CatalogProductDto(String id, String categoryId, String name, BigDecimal price, boolean available,
            BigDecimal discountPercent, BigDecimal cgstRate, BigDecimal sgstRate, BigDecimal vatRate,
            String kitchenStation, String imageUrl) {
        this(id, categoryId, name, price, available, discountPercent, cgstRate, sgstRate, vatRate,
                kitchenStation, imageUrl, true, "ALL", null, List.of(), "NONE", false, Map.of());
    }

    public CatalogProductDto(String id, String categoryId, String name, BigDecimal price, boolean available,
            BigDecimal discountPercent, BigDecimal cgstRate, BigDecimal sgstRate, BigDecimal vatRate,
            String kitchenStation, String imageUrl, boolean vegetarian, String dietaryType) {
        this(id, categoryId, name, price, available, discountPercent, cgstRate, sgstRate, vatRate,
                kitchenStation, imageUrl, vegetarian, dietaryType, null, List.of(), "NONE", false, Map.of());
    }

    public CatalogProductDto(String id, String categoryId, String name, BigDecimal price, boolean available,
            BigDecimal discountPercent, BigDecimal cgstRate, BigDecimal sgstRate, BigDecimal vatRate,
            String kitchenStation, String imageUrl, boolean vegetarian, String dietaryType,
            Integer prepTimeMinutes) {
        this(id, categoryId, name, price, available, discountPercent, cgstRate, sgstRate, vatRate,
                kitchenStation, imageUrl, vegetarian, dietaryType, prepTimeMinutes, List.of(), "NONE", false, Map.of());
    }
}
