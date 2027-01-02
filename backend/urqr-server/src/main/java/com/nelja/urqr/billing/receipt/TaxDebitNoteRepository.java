package com.nelja.urqr.billing.receipt;

import java.time.LocalDate;
import java.util.List;
import java.util.Optional;
import org.springframework.data.jpa.repository.JpaRepository;

public interface TaxDebitNoteRepository extends JpaRepository<TaxDebitNote, String> {
    Optional<TaxDebitNote> findByHotelIdAndCorrectionKey(String hotelId, String correctionKey);
    List<TaxDebitNote> findAllByHotelIdAndDebitNoteDateBetweenOrderByDebitNoteDateAscNoteNumberAsc(
            String hotelId, LocalDate from, LocalDate to);
}
