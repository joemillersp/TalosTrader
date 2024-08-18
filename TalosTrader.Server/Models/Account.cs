using System;
using System.Collections.Generic;

namespace TalosTrader.Server.Models
{
    public class Account
    {
        public string Id { get; set; }
        public string AccountId { get; set; }
        public string AccountVan { get; set; }
        public string AccountTitle { get; set; }
        public string DisplayName { get; set; }
        public string AccountAlias { get; set; }
        public long AccountStatus { get; set; } // Unix time is often stored as a long integer
        public string Currency { get; set; }
        public string Type { get; set; }
        public string TradingType { get; set; }
        public bool Faclient { get; set; }
        public string ClearingStatus { get; set; }
        public bool Covestor { get; set; }
        public ParentAccount Parent { get; set; }
        public string Desc { get; set; }
    }

    public class ParentAccount
    {
        public List<string> Mmc { get; set; } = new List<string>();
        public string AccountId { get; set; }
        public bool IsMParent { get; set; }
        public bool IsMChild { get; set; }
        public bool IsMultiplex { get; set; }
    }
}
