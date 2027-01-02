package com.nelja.urqr.billing.receipt;

import java.time.LocalDate;
import java.util.List;
import org.springframework.data.jpa.repository.JpaRepository;

public interface TaxCreditNoteRepository extends JpaRepository<TaxCreditNote, String> {
    List<TaxCreditNote> findAllByHotelIdAndCreditNoteDateBetweenOrderByCreditNoteDateAscNoteNumberAsc(
            String hotelId, LocalDate from, LocalDate to);
    List<TaxCreditNote> findAllByHotelIdAndOrderIdOrderByCreatedAtAscIdAsc(String hotelId, String orderId);
}
