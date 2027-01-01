/* Marketplace departments for product upload: main departments as on Jumia Kenya, with Dogo's own sub-categories. */
(function () {
  'use strict';
  const tree = {
    'Supermarket': 'Food Cupboard|Rice, Flour & Grains|Cooking Oil|Beverages|Snacks & Confectionery|Dairy & Eggs|Bakery|Fresh Produce|Beer, Wine & Spirits|Household Cleaning|Laundry|Paper & Plastics',
    'Health & Beauty': 'Makeup|Skin Care|Hair Care|Fragrances|Personal Care|Oral Care|Health Care|Vitamins & Supplements|Sexual Wellness',
    'Home & Office': 'Furniture|Kitchen & Dining|Bedding|Bath|Home Decor|Lighting & Solar|Storage & Organisation|Stationery|Office Supplies|Tools & Home Improvement',
    'Appliances': 'Fridges & Freezers|Cookers & Ovens|Washing Machines|Blenders & Juicers|Kettles & Irons|Water Dispensers|Fans & Air Coolers|Vacuum Cleaners',
    'Phones & Tablets': 'Smartphones|Feature Phones|Tablets|Cases & Covers|Chargers & Cables|Power Banks|Earphones|Smart Watches',
    'Computing': 'Laptops|Desktops|Monitors|Printers & Ink|Storage Devices|Networking|Computer Accessories|Software',
    'Electronics': 'Televisions|Home Audio|Headphones & Speakers|Cameras|CCTV & Security|Generators & Power',
    "Women's Fashion": 'Clothing|Shoes|Bags|Jewellery|Watches|Accessories|Lingerie & Sleepwear|Kitenge & Traditional',
    "Men's Fashion": 'Clothing|Shoes|Bags|Watches|Accessories|Underwear & Sleepwear|Traditional Wear',
    "Kids' Fashion": "Boys' Clothing|Girls' Clothing|Kids' Shoes|School Uniforms & Bags",
    'Baby Products': 'Diapering|Feeding|Baby Care|Baby Clothing|Nursery|Strollers & Car Seats',
    'Toys & Games': 'Learning Toys|Dolls|Outdoor Play|Puzzles & Board Games|Party Supplies',
    'Gaming': 'Consoles|Video Games|Controllers & Accessories',
    'Sporting Goods': 'Fitness Equipment|Team Sports|Cycling|Camping & Hiking|Sportswear',
    'Garden & Outdoors': 'Gardening Tools|Seeds & Plants|Outdoor Furniture|Pest Control',
    'Automobile': 'Car Accessories|Spare Parts|Oils & Fluids|Tyres & Batteries|Motorcycle Parts',
    'Pet Supplies': 'Pet Food|Pet Care|Pet Accessories',
    'Books, Movies & Music': 'Books|Movies|Music & Instruments',
    'Agriculture': 'Animal Feeds|Farm Inputs|Farm Tools|Veterinary Supplies',
    'Services & Other': 'Services|Other'
  };
  function addTo(select) {
    for (const [main, subs] of Object.entries(tree)) {
      const group = document.createElement('optgroup');
      group.label = main;
      group.append(...subs.split('|').map(sub => new Option(sub, main + ' / ' + sub)));
      select.append(group);
    }
  }
  window.DogoMarketCategories = { tree, addTo };
})();
