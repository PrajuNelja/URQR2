package com.nelja.urqr.billing.inventory;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;
import com.nelja.urqr.auth.audit.AuditService;
import com.nelja.urqr.auth.security.HotelRlsContext;
import com.nelja.urqr.billing.outbox.OutboxWriter;
import java.math.BigDecimal;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.web.server.ResponseStatusException;

class FinishedItemStockTest {
    final JdbcTemplate jdbc = mock(JdbcTemplate.class);
    final HotelRlsContext rls = mock(HotelRlsContext.class);
    final InventoryService service = spy(new InventoryService(jdbc, rls,
            mock(InventoryRecipeCache.class), mock(AuditService.class), mock(OutboxWriter.class)));

    @Test
    void rejectsFractionalPortionsBeforeChangingStock() {
        assertThrows(ResponseStatusException.class,
                () -> service.enableFinishedStock("hotel", "actor", "dish", new BigDecimal("1.5")));
        verifyNoInteractions(jdbc);
    }

    @Test
    void preservesAnExistingRecipe() {
        when(jdbc.queryForList(anyString(), eq(String.class), eq("hotel"), eq("dish")))
                .thenReturn(List.of("Dosa"));
        doReturn(List.of(new InventoryService.RecipeLine("rice", BigDecimal.TEN)))
                .when(service).listRecipe("hotel", "dish");
        var failure = assertThrows(ResponseStatusException.class,
                () -> service.enableFinishedStock("hotel", "actor", "dish", BigDecimal.TEN));
        assertEquals(409, failure.getStatusCode().value());
        verify(rls).bindHotel("hotel");
        verify(jdbc, never()).update(anyString(), any(Object[].class));
    }

    @Test
    void connectsOneStockUnitPerSoldPortion() {
        String id = UUID.nameUUIDFromBytes("finished:hotel:dish".getBytes(java.nio.charset.StandardCharsets.UTF_8)).toString();
        when(jdbc.queryForList(anyString(), eq(String.class), eq("hotel"), eq("dish"))).thenReturn(List.of("Dosa"));
        doReturn(List.of()).when(service).listRecipe("hotel", "dish");
        when(jdbc.queryForObject(anyString(), eq(Boolean.class), eq("hotel"), eq(id))).thenReturn(false);
        var components = List.of(new InventoryService.RecipeLine(id, BigDecimal.ONE));
        doReturn(components).when(service).replaceRecipe("hotel", "actor", "dish", components);
        service.enableFinishedStock("hotel", "actor", "dish", BigDecimal.TEN);
        verify(service).replaceRecipe("hotel", "actor", "dish", components);
        verify(jdbc).update("INSERT INTO inventory_balance(hotel_id,ingredient_id,available_quantity) VALUES (?,?,?)", "hotel", id, BigDecimal.TEN);
    }

    @Test
    void aRetryNeverReappliesOpeningStock() {
        String id = UUID.nameUUIDFromBytes("finished:hotel:dish".getBytes(java.nio.charset.StandardCharsets.UTF_8)).toString();
        when(jdbc.queryForList(anyString(), eq(String.class), eq("hotel"), eq("dish"))).thenReturn(List.of("Dosa"));
        doReturn(List.of(new InventoryService.RecipeLine(id, BigDecimal.ONE))).when(service).listRecipe("hotel", "dish");
        var existing = new InventoryService.IngredientView(id, "Portions: Dosa", "PORTION", true, BigDecimal.valueOf(7), BigDecimal.ONE);
        doReturn(existing).when(jdbc).queryForObject(anyString(), any(org.springframework.jdbc.core.RowMapper.class), eq("hotel"), eq(id));
        var result = service.enableFinishedStock("hotel", "actor", "dish", BigDecimal.TEN);
        assertEquals(BigDecimal.valueOf(7), result.availableQuantity());
        verify(jdbc, never()).update(anyString(), any(Object[].class));
    }

    @Test
    void cannotConfigureAnotherHotelsItem() {
        when(jdbc.queryForList(anyString(), eq(String.class), eq("hotel"), eq("foreign")))
                .thenReturn(List.of());
        var failure = assertThrows(ResponseStatusException.class,
                () -> service.enableFinishedStock("hotel", "actor", "foreign", BigDecimal.TEN));
        assertEquals(404, failure.getStatusCode().value());
    }
}
