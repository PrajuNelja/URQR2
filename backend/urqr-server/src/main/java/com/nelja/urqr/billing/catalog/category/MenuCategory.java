package com.nelja.urqr.billing.catalog.category;
import jakarta.persistence.*;
import java.util.Collections;
import java.util.HashMap;
import java.util.Map;
import org.hibernate.annotations.JdbcTypeCode;
import org.hibernate.type.SqlTypes;
import com.nelja.urqr.auth.hotel.Hotel;
@Entity @Table(name="menu_category",uniqueConstraints={@UniqueConstraint(name="uk_category_hotel_name",columnNames={"hotel_id","name"}),@UniqueConstraint(name="uk_category_hotel_id",columnNames={"hotel_id","id"})},indexes=@Index(name="ix_category_hotel_active",columnList="hotel_id,active"))
public class MenuCategory {
 @Id @Column(length=96)
 private String id;
 @Column(name = "hotel_id", nullable = false, length = 64)
 private String hotelId;
 @ManyToOne(fetch=FetchType.LAZY) @JoinColumn(name="hotel_id",referencedColumnName="id",insertable=false,updatable=false)
 private Hotel hotel;
 @Column(nullable=false,length=120)
 private String name;
 @Column(nullable=false)
 private boolean active=true;
 @JdbcTypeCode(SqlTypes.JSON)
 @Column(name="translations",nullable=false,columnDefinition="jsonb")
 private Map<String,Map<String,String>> translations=new HashMap<>();
 protected MenuCategory(){}
    public MenuCategory(String id,String hotelId,String name){this.id=id;this.hotelId=hotelId;rename(name);}
 public String getId(){return id;} public String getHotelId(){return hotelId;}
    public String getName(){return name;} public boolean isActive(){return active;}
 public Map<String,Map<String,String>> getTranslations(){return translations==null?Map.of():Collections.unmodifiableMap(translations);}
 public void setTranslations(Map<String,Map<String,String>> translations){this.translations=translations==null?new HashMap<>():new HashMap<>(translations);}
 public void rename(String name){if(name==null||name.isBlank()||name.length()>120)throw new IllegalArgumentException("Name is required and must be at most 120 characters");this.name=name.trim();}
 public void setActive(boolean active){this.active=active;}
}
