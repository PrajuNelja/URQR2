package com.nelja.urqr.billing.receipt;

import java.time.LocalDate;
import java.util.List;
import java.util.Optional;
import org.springframework.data.jpa.repository.JpaRepository;

public interface ReceiptRepository extends JpaRepository<Receipt, String> {
    Optional<Receipt> findByHotelIdAndOrderId(String hotel, String order);
    Optional<Receipt> findByHotelIdAndId(String hotel, String id);
    Optional<Receipt> findByHotelIdAndReceiptNumber(String hotel, String number);
    List<Receipt> findAllByHotelIdAndInvoiceDateBetweenOrderByInvoiceDateAscReceiptNumberAsc(
            String hotel, LocalDate from, LocalDate to);
}
