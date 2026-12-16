-- Links staff to shops (shop = category with is_shop = 1). Required for /auditing staff list and complete-for-shop.
CREATE TABLE IF NOT EXISTS `staff_shops` (
  `staff_id` int(11) NOT NULL,
  `shop_id` int(11) NOT NULL,
  PRIMARY KEY (`staff_id`, `shop_id`),
  KEY `idx_staff_shops_shop` (`shop_id`),
  CONSTRAINT `staff_shops_staff_fk` FOREIGN KEY (`staff_id`) REFERENCES `staff` (`id`) ON DELETE CASCADE,
  CONSTRAINT `staff_shops_shop_fk` FOREIGN KEY (`shop_id`) REFERENCES `categories` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
